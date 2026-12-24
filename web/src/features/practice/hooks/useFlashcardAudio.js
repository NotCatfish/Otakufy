import { useEffect, useRef } from 'react';
import { SETTINGS_KEYS, getSetting } from '../../profile/utils/settingsUtils';
import { fetchWithGuestPass } from '../../../lib/guestPassClient';

/**
 * Manages TTS audio preloading, LRU Blob URL cache, playback, and auto-audio for FlashcardView.
 */
export function useFlashcardAudio({
  appState,
  queue,
  currentIndex,
  currentCard,
  category,
  displayCategory,
  status,
  getCardAudioUrl,
  getAuthHeaders,
  onKanjiLockedToast,
}) {
  const ttsAudioRef = useRef(null);
  const audioBlobCacheRef = useRef(new Map());
  const audioInFlightRef = useRef(new Map());
  const audioSessionAbortRef = useRef(null);

  const stopAudio = () => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.currentTime = 0;
      ttsAudioRef.current = null;
    }
  };

  const preloadAudioUrl = (url) => {
    if (!url) return Promise.resolve(null);
    const cached = audioBlobCacheRef.current.get(url);
    if (cached) return Promise.resolve(cached);
    const existing = audioInFlightRef.current.get(url);
    if (existing) return existing;

    const signal = audioSessionAbortRef.current?.signal;
    const promise = (async () => {
      try {
        const headers = await getAuthHeaders();
        const fetchOpts = signal ? { signal, headers } : { headers };
        const fetcher = headers.Authorization ? fetch : fetchWithGuestPass;
        const res = await fetcher(url, fetchOpts);
        if (!res.ok) return null;
        const blob = await res.blob();
        if (signal?.aborted || !blob.size) return null;
        const blobUrl = URL.createObjectURL(blob);
        const cache = audioBlobCacheRef.current;
        if (cache.size >= 24) {
          const oldestKey = cache.keys().next().value;
          const oldestUrl = cache.get(oldestKey);
          cache.delete(oldestKey);
          try { URL.revokeObjectURL(oldestUrl); } catch {}
        }
        cache.set(url, blobUrl);
        return blobUrl;
      } catch {
        return null;
      } finally {
        audioInFlightRef.current.delete(url);
      }
    })();

    audioInFlightRef.current.set(url, promise);
    return promise;
  };

  // Cleanup cached Blob URLs and session aborts only when queue changes or unmounts
  useEffect(() => {
    audioSessionAbortRef.current = new AbortController();
    const cache = audioBlobCacheRef.current;
    return () => {
      audioSessionAbortRef.current?.abort();
      audioInFlightRef.current.clear();
      cache.forEach((blobUrl) => {
        try { URL.revokeObjectURL(blobUrl); } catch {}
      });
      cache.clear();
    };
  }, [queue]);

  // Rolling 5-question audio preloader: load current question first, then next 5
  useEffect(() => {
    if (appState !== 'playing' || !queue || queue.length === 0) return;
    let cancelled = false;

    (async () => {
      const currentUrl = getCardAudioUrl(queue[currentIndex]);
      if (currentUrl) {
        await preloadAudioUrl(currentUrl);
      }
      if (cancelled) return;

      const upcomingUrls = queue
        .slice(currentIndex + 1, currentIndex + 6)
        .map((c) => getCardAudioUrl(c))
        .filter(Boolean);

      for (let i = 0; i < upcomingUrls.length; i += 2) {
        if (cancelled) break;
        await Promise.all(upcomingUrls.slice(i, i + 2).map(preloadAudioUrl));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [appState, queue, currentIndex, category, status, currentCard?.answer]);

  const playCardSpeechAudio = async () => {
    if (!currentCard || typeof window === 'undefined') return;
    if (displayCategory === 'listening') {
      window.dispatchEvent(new CustomEvent('otakufy-listening-toggle'));
      return;
    }

    const ttsUrl = getCardAudioUrl(currentCard);
    if (!ttsUrl) return;

    stopAudio();

    const blobUrl = (await preloadAudioUrl(ttsUrl)) || ttsUrl;
    const audio = new Audio(blobUrl);
    ttsAudioRef.current = audio;
    audio.play().catch(() => {});
  };

  const playAudio = async () => {
    if (status === 'idle' && (displayCategory === 'kanji' || displayCategory === 'kana')) {
      onKanjiLockedToast?.('Audio can only be played after the question is answered.');
      return;
    }
    await playCardSpeechAudio();
  };

  useEffect(() => {
    if (status !== 'idle' && displayCategory !== 'listening' && typeof window !== 'undefined' && getSetting(SETTINGS_KEYS.AUTO_AUDIO, false)) {
      playCardSpeechAudio();
    }
  }, [status]);

  const resolveAudioUrl = (url) => audioBlobCacheRef.current.get(url) || url;

  return { playAudio, stopAudio, resolveAudioUrl };
}
