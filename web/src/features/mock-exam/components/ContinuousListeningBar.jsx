"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, Volume2, Loader2, Lock } from 'lucide-react';
import { formatTimer } from '../utils/mockScoring';
import { buildTimeline, playPinPonChime } from '../utils/listeningBroadcast';
import { getAuthHeaders } from '@/features/practice/services/deckCacheService';
import { fetchWithGuestPass } from '@/lib/guestPassClient';

const getNowMs = () => Date.now();
const getPerfNowMs = () => performance.now();

export default function ContinuousListeningBar({
  questions = [],
  mode = 'flexible',
  timeLimitSeconds = 3300,
  initialElapsedSec = 0,
  isSubmitted = false,
  startedAt = null,
  onStart,
  onPauseChange,
  onActiveQuestionChange,
  onComplete,
}) {
  const timeline = useMemo(() => buildTimeline(questions), [questions]);

  const audioCtxRef = useRef(null);
  const buffersRef = useRef({});
  const durationsRef = useRef({});
  const sourceRef = useRef(null);
  const stateRef = useRef({
    segIdx: 0,
    segOffset: 0,
    isPlaying: false,
    hasStarted: Boolean(startedAt) || initialElapsedSec > 0,
    needsInitialSeek: (mode === 'strict' && Boolean(startedAt)) || initialElapsedSec > 0,
    segStartedAtPerf: 0,
  });

  const [hasStarted, setHasStarted] = useState(Boolean(startedAt) || initialElapsedSec > 0);
  const [rawIsPlaying, setIsPlaying] = useState(false);
  const isPlaying = !isSubmitted && rawIsPlaying;
  const [isBuffering, setIsBuffering] = useState(false);
  const [decodedCount, setDecodedCount] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(() => {
    const initOffset = mode === 'strict' && startedAt
      ? Math.max(0, (getNowMs() - startedAt) / 1000)
      : Math.max(0, initialElapsedSec);
    return Math.min(initOffset, timeLimitSeconds);
  });
  const [totalDurationSec, setTotalDurationSec] = useState(() =>
    timeline.reduce((acc, s) => acc + (s.type === 'pause' ? s.durationSec : s.estimatedSec || 5), 0)
  );
  const [currentLabel, setCurrentLabel] = useState('Ready to start Listening track');
  const [rawScrollLockPopup, setScrollLockPopup] = useState(false);
  const scrollLockPopup = !isSubmitted && !hasStarted && rawScrollLockPopup;
  const popupTimerRef = useRef(null);

  const audioSegments = useMemo(() => timeline.filter((s) => s.type === 'audio' && s.url), [timeline]);

  const getSegDuration = (seg) => {
    if (seg.type === 'pause' || seg.type === 'chime') return seg.durationSec;
    return durationsRef.current[seg.url] ?? seg.estimatedSec ?? 5;
  };

  const recomputeTotalDuration = () => {
    const total = timeline.reduce((acc, seg) => acc + getSegDuration(seg), 0);
    setTotalDurationSec(Math.round(total));
  };

  const computeElapsedUpTo = (segIdx, segOffset) => {
    let sum = 0;
    for (let i = 0; i < segIdx && i < timeline.length; i++) {
      sum += getSegDuration(timeline[i]);
    }
    return sum + segOffset;
  };

  const getAudioCtx = () => {
    if (!audioCtxRef.current) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  };

  const stopActiveSource = () => {
    if (sourceRef.current) {
      try {
        sourceRef.current.onended = null;
        sourceRef.current.stop();
        sourceRef.current.disconnect();
      } catch {}
      sourceRef.current = null;
    }
  };

  // Batch pre-fetch & decode audio segments (1 announcement pack + 1 pack per Mondai)
  useEffect(() => {
    if (isSubmitted || audioSegments.length === 0) return;
    let cancelled = false;
    const seenUrls = new Set();
    const uniqueSegs = audioSegments.filter((s) => {
      if (seenUrls.has(s.url)) return false;
      seenUrls.add(s.url);
      return true;
    });

    const annUrls = uniqueSegs.filter((s) => s.url.includes('/announcement')).map((s) => s.url);
    const qUrls = uniqueSegs.filter((s) => !s.url.includes('/announcement')).map((s) => s.url);

    // Group question URLs by Mondai order (~8 per batch); preload strictly 1 batch ahead
    const batches = [];
    if (annUrls.length > 0) batches.push(annUrls);
    for (let i = 0; i < qUrls.length; i += 8) {
      batches.push(qUrls.slice(i, i + 8));
    }

    const initialBatches = batches.slice(0, annUrls.length > 0 ? 2 : 1);

    (async () => {
      let count = 0;
      const authHeaders = await getAuthHeaders({
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      });
      for (const batchUrls of initialBatches) {
        if (cancelled) break;
        const missing = batchUrls.filter((u) => !buffersRef.current[u]);
        if (missing.length === 0) {
          count += batchUrls.length;
          setDecodedCount(count);
          continue;
        }
        try {
          const fetcher = authHeaders.Authorization ? fetch : fetchWithGuestPass;
          const res = await fetcher('/api/listening/batch-pack', {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ urls: missing }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const packed = await res.arrayBuffer();
          const view = new DataView(packed);
          const ctx = getAudioCtx();
          let offset = 0;

          for (const url of missing) {
            if (cancelled || offset + 4 > packed.byteLength) break;
            const len = view.getUint32(offset, false);
            offset += 4;
            if (len > 0 && offset + len <= packed.byteLength) {
              const slice = packed.slice(offset, offset + len);
              try {
                const audioBuf = await ctx.decodeAudioData(slice);
                if (!cancelled) {
                  buffersRef.current[url] = audioBuf;
                  durationsRef.current[url] = audioBuf.duration;
                }
              } catch (decErr) {
                console.warn('Decode failed for', url, decErr);
              }
            }
            offset += len;
          }
          count += batchUrls.length;
          if (!cancelled) {
            setDecodedCount(count);
            recomputeTotalDuration();
          }
        } catch (err) {
          console.warn('Batch listening preload failed:', err);
          count += batchUrls.length;
          if (!cancelled) setDecodedCount(count);
        }
      }
    })();

    return () => {
      cancelled = true;
      buffersRef.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioSegments, isSubmitted]);

  const playSegmentAt = async (idx, offsetSec = 0) => {
    if (isSubmitted || idx >= timeline.length) {
      stopActiveSource();
      stateRef.current.isPlaying = false;
      setIsPlaying(false);
      setIsBuffering(false);
      setCurrentLabel('Listening Complete');
      if (onActiveQuestionChange) onActiveQuestionChange(null);
      if (onComplete) onComplete();
      return;
    }

    const seg = timeline[idx];
    stateRef.current.segIdx = idx;
    stateRef.current.segOffset = offsetSec;
    stateRef.current.segStartedAtPerf = getPerfNowMs() - offsetSec * 1000;
    setCurrentLabel(seg.label);
    if (onActiveQuestionChange) onActiveQuestionChange(seg.questionId || null);

    // In one-way Strict Mode, evict past decoded PCM AudioBuffers to bound RAM
    if (mode === 'strict' && idx >= 2) {
      for (let j = idx - 2; j >= 0; j -= 1) {
        const pastUrl = timeline[j]?.url;
        if (!pastUrl || !buffersRef.current[pastUrl]) break;
        delete buffersRef.current[pastUrl];
      }
    }

    if (seg.type === 'pause') {
      setIsBuffering(false);
      return;
    }

    if (seg.type === 'chime') {
      setIsBuffering(false);
      if (offsetSec < 0.2) {
        playPinPonChime(getAudioCtx());
      }
      return;
    }

    // Audio segment: wait for decode if not yet ready
    let buf = buffersRef.current[seg.url];
    if (!buf) {
      setIsBuffering(true);
      try {
        const headers = await getAuthHeaders();
        const fetcher = headers.Authorization ? fetch : fetchWithGuestPass;
        const res = await fetcher(seg.url, { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arrBuf = await res.arrayBuffer();
        const ctx = getAudioCtx();
        buf = await ctx.decodeAudioData(arrBuf);
        buffersRef.current[seg.url] = buf;
        durationsRef.current[seg.url] = buf.duration;
        recomputeTotalDuration();
      } catch (err) {
        console.warn('Audio segment fetch failed, skipping segment:', err);
        setIsBuffering(false);
        if (stateRef.current.isPlaying) {
          playSegmentAt(idx + 1, 0);
        }
        return;
      }
      setIsBuffering(false);
    }

    if (!stateRef.current.isPlaying) return;

    const clampedOffset = Math.min(Math.max(0, offsetSec), Math.max(0, buf.duration - 0.05));
    const ctx = getAudioCtx();
    stopActiveSource();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    stateRef.current.segStartedAtPerf = getPerfNowMs() - clampedOffset * 1000;

    src.onended = () => {
      if (sourceRef.current === src && stateRef.current.isPlaying) {
        playSegmentAt(idx + 1, 0);
      }
    };
    sourceRef.current = src;
    src.start(0, clampedOffset);
  };

  // Progress & pause-segment advancement ticker
  useEffect(() => {
    if (!isPlaying || isSubmitted) return;
    const id = setInterval(() => {
      const st = stateRef.current;
      if (!st.isPlaying) return;
      const seg = timeline[st.segIdx];
      if (!seg) return;

      const curOffset = (performance.now() - st.segStartedAtPerf) / 1000;
      st.segOffset = curOffset;

      if ((seg.type === 'pause' || seg.type === 'chime') && curOffset >= seg.durationSec) {
        playSegmentAt(st.segIdx + 1, 0);
        return;
      }

      const totalElapsed = computeElapsedUpTo(st.segIdx, Math.min(curOffset, getSegDuration(seg)));
      setElapsedSec(Math.min(totalElapsed, timeLimitSeconds));
    }, 200);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, isSubmitted, timeline, timeLimitSeconds]);

  // Stop audio on submit or unmount
  useEffect(() => {
    if (isSubmitted) {
      stopActiveSource();
      stateRef.current.isPlaying = false;
    }
    return () => {
      stopActiveSource();
    };
  }, [isSubmitted]);

  // Strict scroll lock until user clicks Play Listening Exam
  useEffect(() => {
    if (isSubmitted || hasStarted) {
      return;
    }

    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    window.scrollTo(0, 0);

    const triggerPopup = () => {
      setScrollLockPopup(true);
      if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
      popupTimerRef.current = setTimeout(() => setScrollLockPopup(false), 2800);
    };

    const onWheel = (e) => {
      e.preventDefault();
      triggerPopup();
    };

    const onTouchMove = (e) => {
      e.preventDefault();
      triggerPopup();
    };

    const onKeyDown = (e) => {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Space', ' ', 'End', 'Home'].includes(e.key)) {
        e.preventDefault();
        triggerPopup();
      }
    };

    const onScroll = () => {
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
        triggerPopup();
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll);
      if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
    };
  }, [isSubmitted, hasStarted]);

  const handleStartOrToggle = () => {
    if (isSubmitted) return;
    getAudioCtx();

    if (!stateRef.current.hasStarted) {
      stateRef.current.hasStarted = true;
      setHasStarted(true);
      if (onStart) onStart();

      // In Strict Mode after tab reload, fast-forward to wall-clock elapsed position
      let startIdx = 0;
      let startOffset = 0;
      if (mode === 'strict' && startedAt) {
        let rem = Math.max(0, (Date.now() - startedAt) / 1000);
        while (startIdx < timeline.length) {
          const d = getSegDuration(timeline[startIdx]);
          if (rem < d) {
            startOffset = rem;
            break;
          }
          rem -= d;
          startIdx += 1;
        }
      }

      stateRef.current.isPlaying = true;
      setIsPlaying(true);
      playSegmentAt(startIdx, startOffset);
      return;
    }

    // Strict mode: cannot pause once started (unless resuming after a page reload)
    if (mode === 'strict') {
      if (!stateRef.current.isPlaying) {
        let startIdx = 0;
        let startOffset = 0;
        if (startedAt) {
          let rem = Math.max(0, (Date.now() - startedAt) / 1000);
          while (startIdx < timeline.length) {
            const d = getSegDuration(timeline[startIdx]);
            if (rem < d) {
              startOffset = rem;
              break;
            }
            rem -= d;
            startIdx += 1;
          }
        }
        stateRef.current.isPlaying = true;
        setIsPlaying(true);
        playSegmentAt(startIdx, startOffset);
      }
      return;
    }

    // Flexible mode: Play / Pause only
    if (stateRef.current.isPlaying) {
      const curOffset = (performance.now() - stateRef.current.segStartedAtPerf) / 1000;
      stateRef.current.segOffset = curOffset;
      stateRef.current.isPlaying = false;
      stopActiveSource();
      setIsPlaying(false);
      if (onPauseChange) onPauseChange(true);
    } else {
      if (stateRef.current.needsInitialSeek) {
        stateRef.current.needsInitialSeek = false;
        let rem = Math.max(0, initialElapsedSec);
        let idx = 0;
        let offset = 0;
        while (idx < timeline.length) {
          const d = getSegDuration(timeline[idx]);
          if (rem < d) {
            offset = rem;
            break;
          }
          rem -= d;
          idx += 1;
        }
        stateRef.current.segIdx = idx;
        stateRef.current.segOffset = offset;
      }
      stateRef.current.isPlaying = true;
      setIsPlaying(true);
      if (onStart) onStart();
      if (onPauseChange) onPauseChange(false);
      playSegmentAt(stateRef.current.segIdx, stateRef.current.segOffset);
    }
  };

  const progressPct = timeLimitSeconds > 0 ? Math.min(100, (elapsedSec / timeLimitSeconds) * 100) : 0;
  const isStrictLocked = mode === 'strict' && isPlaying;

  return (
    <div className="mb-6 sm:mb-8 rounded-2xl border border-[var(--strong-border)] bg-[var(--surface)]/80 p-3.5 sm:p-5 space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-3">
          {!isSubmitted && (
            <button
              type="button"
              disabled={isStrictLocked}
              onClick={handleStartOrToggle}
              className={`inline-flex items-center gap-2 px-4 sm:px-6 py-2.5 rounded-full text-xs font-bold uppercase tracking-[0.14em] sm:tracking-[0.16em] transition-all ${
                isStrictLocked
                  ? 'bg-[var(--foreground)]/15 text-[var(--foreground)] border border-[var(--strong-border)] cursor-default'
                  : 'border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] cursor-pointer shadow-sm'
              }`}
            >
              {isBuffering ? (
                <Loader2 size={14} className="animate-spin" />
              ) : isPlaying ? (
                mode === 'strict' ? <Volume2 size={14} /> : <Pause size={14} />
              ) : (
                <Play size={14} />
              )}
              <span>
                {!hasStarted
                  ? 'Play Listening Exam'
                  : mode === 'strict'
                  ? isPlaying
                    ? 'Playing (Locked)'
                    : 'Resume Broadcast'
                  : isPlaying
                  ? 'Pause'
                  : 'Resume'}
              </span>
            </button>
          )}
        </div>

        <div className="text-xs font-mono text-[var(--foreground)] shrink-0">
          {formatTimer(Math.floor(elapsedSec))} / {formatTimer(timeLimitSeconds)}
        </div>
      </div>

      {/* Read-only timebar (0s to end) */}
      <div className="w-full h-2 rounded-full bg-[var(--background)] border border-[var(--strong-border)]/70 overflow-hidden pointer-events-none select-none">
        <div
          className="h-full bg-[var(--foreground)] transition-[width] duration-200 ease-linear"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {scrollLockPopup && (
        <div className="fixed bottom-5 sm:bottom-8 left-1/2 -translate-x-1/2 w-[calc(100vw-2rem)] sm:w-auto max-w-md z-50 flex items-center gap-3 px-4 sm:px-5 py-3 sm:py-3.5 rounded-2xl border border-red-500/40 bg-[var(--background)]/95 backdrop-blur-md shadow-2xl text-xs sm:text-sm text-[var(--foreground)]">
          <span className="p-1.5 rounded-full bg-red-500/15 text-red-400 shrink-0">
            <Lock size={14} />
          </span>
          <span>Click Play Listening Exam above to start the audio and unlock scrolling.</span>
        </div>
      )}
    </div>
  );
}
