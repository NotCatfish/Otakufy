"use client";

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import MockExamSheet from './MockExamSheet';
import StrictMockExam from './StrictMockExam';
import {
  MOCK_LEVELS,
  STRICT_STORAGE_KEY,
  loadSlots,
  reconcileStrictDeadlines,
  saveSlots,
  saveStrictSession,
  saveStrictSessionDebounced,
} from '../utils/mockExamStorage';
import { getAuthHeaders } from '@/features/practice/services/deckCacheService';
import { fetchWithGuestPass } from '@/lib/guestPassClient';
import { decodeAnswerBlob } from '@/features/practice/utils/kanjiObfuscator';
import { computeMockScorecard } from '../utils/mockScoring';

function decodeGuestMockPart(exam, part) {
  if (!exam) return exam;
  const includeP1 = part === 1 || part === '1' || part === 'both';
  const includeP2 = part === 2 || part === '2' || part === 'both';
  const decodeList = (qs) =>
    (qs || []).map((q) => {
      if (!q?._ab || !q?.id) return q;
      const decoded = decodeAnswerBlob(String(q.id), q._ab);
      if (!decoded) return q;
      return {
        ...q,
        correct_answer: decoded.answer !== undefined ? decoded.answer : q.correct_answer,
        dialogue: decoded.dialogue !== undefined ? decoded.dialogue : q.dialogue,
        explanation: decoded.explanation !== undefined ? decoded.explanation : q.explanation,
      };
    });
  return {
    ...exam,
    part1: includeP1 && exam.part1 ? { ...exam.part1, questions: decodeList(exam.part1.questions) } : exam.part1,
    part2: includeP2 && exam.part2 ? { ...exam.part2, questions: decodeList(exam.part2.questions) } : exam.part2,
  };
}

function mergeCorrectAnswersIntoExam(exam, correctAnswers) {
  if (!exam || !correctAnswers || typeof correctAnswers !== 'object') return exam;
  const patch = (qs) =>
    (qs || []).map((q) =>
      correctAnswers[q.id] !== undefined ? { ...q, correct_answer: correctAnswers[q.id] } : q
    );
  return {
    ...exam,
    part1: exam.part1 ? { ...exam.part1, questions: patch(exam.part1.questions) } : exam.part1,
    part2: exam.part2 ? { ...exam.part2, questions: patch(exam.part2.questions) } : exam.part2,
  };
}

export default function MockExamClient() {
  const [selectedLevel, setSelectedLevel] = useState(null);
  const [slots, setSlots] = useState([null, null]);
  const [activeSession, setActiveSession] = useState(null);
  const [boundSlotIdx, setBoundSlotIdx] = useState(null);
  const [strictSession, setStrictSession] = useState(null);
  const [generatingMode, setGeneratingMode] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [badgeStatus, setBadgeStatus] = useState(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const refreshBadgeStatus = useCallback(async () => {
    try {
      const authHeaders = await getAuthHeaders();
      if (!authHeaders?.Authorization) {
        setBadgeStatus(null);
        return;
      }
      const res = await fetch('/api/mock-exam/badge/status', {
        headers: { ...authHeaders },
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        setBadgeStatus(data);
      }
    } catch {}
  }, []);

  useEffect(() => {
    getAuthHeaders()
      .then((h) => {
        const signed = Boolean(h?.Authorization);
        setIsSignedIn(signed);
        if (signed) refreshBadgeStatus();
      })
      .catch(() => {});
  }, [refreshBadgeStatus]);

  useEffect(() => {
    if (!badgeStatus?.global_cooldown_until) return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [badgeStatus?.global_cooldown_until]);

  useEffect(() => {
    if (strictSession?.mode !== 'badge' || !strictSession?.attemptId || strictSession?.stage === 'finished') return;
    const payload = {
      attempt_id: strictSession.attemptId,
      current_stage: strictSession.stage || 'part1',
      draft_answers: strictSession.answers || {},
    };
    const syncDraft = (keepalive = false) => {
      getAuthHeaders().then((h) => {
        if (!h?.Authorization) return;
        fetch('/api/mock-exam/badge/save-draft', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...h },
          body: JSON.stringify(payload),
          keepalive,
        }).catch(() => {});
      });
    };
    const timer = setTimeout(() => syncDraft(false), 1200);
    const onHide = () => syncDraft(true);
    window.addEventListener('pagehide', onHide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', onHide);
    };
  }, [strictSession?.mode, strictSession?.attemptId, strictSession?.stage, strictSession?.answers]);

  const selectLevel = useCallback((lvl) => {
    setSelectedLevel(lvl);
    if (lvl) {
      setSlots(loadSlots(lvl));
    }
    setActiveSession(null);
    setBoundSlotIdx(null);
    setErrorMsg('');
  }, []);

  // Auto-resume any active Strict Exam even if tab was closed and reopened, or pre-select ?level=
  useEffect(() => {
    if (typeof window === 'undefined') return;
    queueMicrotask(() => {
      try {
        const raw = localStorage.getItem(STRICT_STORAGE_KEY);
        if (raw) {
          const parsed = reconcileStrictDeadlines(JSON.parse(raw));
          if (parsed?.exam) {
            saveStrictSession(parsed);
            setStrictSession(parsed);
            selectLevel(parsed.level || parsed.exam.level || 'N1');
            return;
          }
        }
      } catch {
        localStorage.removeItem(STRICT_STORAGE_KEY);
      }

      const queryLevel = new URLSearchParams(window.location.search).get('level');
      if (queryLevel) {
        const matched = MOCK_LEVELS.find(
          (m) => m.id.toLowerCase() === queryLevel.trim().toLowerCase()
        );
        if (matched) {
          selectLevel(matched.id);
        }
      }
    });
  }, [selectLevel]);

  const updateActiveSession = useCallback(
    (updater) => {
      setActiveSession((prev) => {
        if (!prev) return prev;
        const updated = updater(prev);
        if (boundSlotIdx !== null && selectedLevel) {
          setSlots((prevSlots) => {
            const nextSlots = [...prevSlots];
            nextSlots[boundSlotIdx] = updated;
            saveSlots(selectedLevel, nextSlots);
            return nextSlots;
          });
        }
        return updated;
      });
    },
    [boundSlotIdx, selectedLevel]
  );

  const syncMockPartSubmit = useCallback(async (level, mode, part, answers = {}) => {
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const endpoint = headers.Authorization ? '/api/mock-exam/submit-part' : '/api/mock-exam/grade-demo';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ level, mode, part, answers }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.detail?.message || data?.detail || `Could not submit mock exam (${res.status}).`;
        setErrorMsg(msg);
        return { ok: false, status: res.status, error: msg };
      }
      setErrorMsg('');
      return { ok: true, data };
    } catch (err) {
      const msg = err?.message || 'Mock exam submission failed.';
      console.warn('Mock exam part sync failed:', err);
      setErrorMsg(msg);
      return { ok: false, status: 0, error: msg };
    }
  }, []);

  const handleGenerateNewExam = async (mode = 'flexible') => {
    if (!selectedLevel) return;
    setGeneratingMode(mode);
    setErrorMsg('');
    try {
      const headers = await getAuthHeaders();
      const fetcher = headers.Authorization ? fetch : fetchWithGuestPass;
      const res = await fetcher(
        `/api/mock-exam/generate?level=${encodeURIComponent(selectedLevel)}&mode=${encodeURIComponent(mode)}`,
        { headers }
      );
      const exam = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(exam?.detail?.message || exam?.detail || `Failed to generate mock exam (${res.status})`);
      }

      if (mode === 'strict') {
        const now = Date.now();
        const p1Ms = (exam.part1?.time_limit_seconds || 6000) * 1000;
        const newStrict = {
          level: selectedLevel,
          exam,
          answers: {},
          stage: 'part1',
          part1Deadline: now + p1Ms,
          breakDeadline: null,
          part2Deadline: null,
        };
        saveStrictSession(newStrict);
        setStrictSession(newStrict);
        return;
      }

      setActiveSession({
        exam,
        exam_hash: exam.exam_hash || exam.exam_id,
        answers: {},
        part1Remaining: exam.part1?.time_limit_seconds || 6000,
        part2Remaining: exam.part2?.time_limit_seconds || 2400,
        part1Submitted: false,
        part2Submitted: false,
        updatedAt: new Date().toISOString(),
      });
      setBoundSlotIdx(null);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not reach the Mock Exam API.');
    } finally {
      setGeneratingMode(null);
    }
  };

  // Strict Mode handlers
  const handleStrictSelectAnswer = useCallback((questionId, option) => {
    setStrictSession((prev) => {
      if (!prev) return prev;
      const next = {
        ...prev,
        answers: { ...(prev.answers || {}), [questionId]: option },
      };
      saveStrictSessionDebounced(next);
      return next;
    });
  }, []);

  const enrichPart2Review = useCallback(async (questions, applyFn) => {
    const ids = (questions || []).map((q) => q.id).filter(Boolean);
    if (ids.length === 0) return;
    try {
      const res = await fetch('/api/mock-exam/review-details', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_ids: ids }),
      });
      if (!res.ok) return;
      const details = await res.json();
      applyFn(details);
    } catch (err) {
      console.warn('Failed to fetch Part 2 review details:', err);
    }
  }, []);

  const handleStrictAdvanceStage = useCallback(async (targetStage, timestamp = Date.now()) => {
    if (targetStage === 'finished') {
      const part2QuestionsForReview = strictSession?.exam?.part2?.questions || [];
      if (strictSession?.mode === 'badge' && strictSession?.attemptId) {
        try {
          const authHeaders = await getAuthHeaders();
          const res = await fetch('/api/mock-exam/badge/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              attempt_id: strictSession.attemptId,
              answers: strictSession?.answers || {},
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setErrorMsg(typeof data?.detail === 'string' ? data.detail : data?.detail?.message || 'Could not submit Badge Exam.');
            return;
          }
          setStrictSession((prev) => {
            if (!prev) return prev;
            const next = {
              ...prev,
              stage: 'finished',
              exam: mergeCorrectAnswersIntoExam(prev.exam, data.correct_answers),
              scorecard: data.scorecard || prev.scorecard || null,
              badgeResult: {
                level: data.level,
                passed: data.passed,
                answered_ratio: data.answered_ratio,
                consecutive_passes: data.consecutive_passes,
                required_passes: data.required_passes,
                badge_earned: data.badge_earned,
                new_jlpt_rank: data.new_jlpt_rank,
                cooldown_until: data.cooldown_until,
              },
            };
            saveStrictSession(next);
            return next;
          });
          refreshBadgeStatus();
        } catch (err) {
          setErrorMsg(err?.message || 'Could not submit Badge Exam.');
          return;
        }
      } else if (!isSignedIn && strictSession?.exam) {
        const decodedExam = decodeGuestMockPart(strictSession.exam, 'both');
        const localScorecard = computeMockScorecard(decodedExam, strictSession?.answers || {});
        setStrictSession((prev) => {
          if (!prev) return prev;
          const next = {
            ...prev,
            stage: 'finished',
            exam: decodedExam,
            scorecard: localScorecard,
          };
          saveStrictSession(next);
          return next;
        });
        return;
      } else {
        const result = await syncMockPartSubmit(
          strictSession?.level || selectedLevel,
          'strict',
          'both',
          strictSession?.answers || {}
        );
        if (!result.ok) return;

        setStrictSession((prev) => {
          if (!prev) return prev;
          const next = {
            ...prev,
            stage: 'finished',
            exam: mergeCorrectAnswersIntoExam(prev.exam, result.data?.correct_answers),
            scorecard: result.data?.scorecard || prev.scorecard || null,
          };
          saveStrictSession(next);
          return next;
        });
      }

      if (part2QuestionsForReview.length > 0) {
        enrichPart2Review(part2QuestionsForReview, (details) => {
          setStrictSession((prev) => {
            if (!prev?.exam?.part2) return prev;
            const next = {
              ...prev,
              exam: {
                ...prev.exam,
                part2: {
                  ...prev.exam.part2,
                  questions: prev.exam.part2.questions.map((q) => ({
                    ...q,
                    dialogue: details[q.id]?.dialogue ?? q.dialogue ?? [],
                    explanation: details[q.id]?.explanation ?? q.explanation ?? null,
                  })),
                },
              },
            };
            saveStrictSession(next);
            return next;
          });
        });
      }
      return;
    }

    setStrictSession((prev) => {
      if (!prev) return prev;
      const breakMs = (prev.exam?.config?.break_min || 15) * 60 * 1000;
      const next = { ...prev, stage: targetStage };

      if (targetStage === 'break') {
        next.breakDeadline = timestamp + breakMs;
      } else if (targetStage === 'part2') {
        next.part2Deadline = null;
        next.listeningStartedAt = null;
      }
      saveStrictSession(next);
      return next;
    });
  }, [enrichPart2Review, refreshBadgeStatus, selectedLevel, strictSession, syncMockPartSubmit]);

  const handleStartBadgeExam = async (lvl) => {
    setGeneratingMode('badge');
    setErrorMsg('');
    try {
      const authHeaders = await getAuthHeaders();
      if (!authHeaders?.Authorization) {
        setErrorMsg('Please sign in to take a JLPT Badge Exam.');
        return;
      }
      const res = await fetch('/api/mock-exam/badge/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ level: lvl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.detail?.message || (typeof data?.detail === 'string' ? data.detail : 'Could not start Badge Exam.');
        setErrorMsg(msg);
        refreshBadgeStatus();
        return;
      }
      const nextStrict = {
        mode: 'badge',
        attemptId: data.attempt_id,
        level: data.level,
        exam: data.exam,
        answers: data.draft_answers || {},
        stage: data.current_stage || 'part1',
        part1Deadline: Date.parse(data.part1_deadline),
        breakDeadline: null,
        part2Deadline: null,
        listeningStartedAt: null,
      };
      saveStrictSession(nextStrict);
      setStrictSession(nextStrict);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not start Badge Exam.');
    } finally {
      setGeneratingMode(null);
    }
  };

  const handleResumeActiveBadgeExam = () => {
    const act = badgeStatus?.active_attempt;
    if (!act?.exam) return;
    const nextStrict = {
      mode: 'badge',
      attemptId: act.attempt_id,
      level: act.level,
      exam: act.exam,
      answers: act.draft_answers || {},
      stage: act.current_stage || 'part1',
      part1Deadline: Date.parse(act.part1_deadline),
      breakDeadline: null,
      part2Deadline: null,
      listeningStartedAt: null,
    };
    saveStrictSession(nextStrict);
    setStrictSession(nextStrict);
  };

  const handleStrictStartListening = useCallback((timestamp = Date.now()) => {
    setStrictSession((prev) => {
      if (!prev || prev.listeningStartedAt) return prev;
      const part2Ms = (prev.exam?.part2?.time_limit_seconds || 2400) * 1000;
      const next = {
        ...prev,
        listeningStartedAt: timestamp,
        part2Deadline: timestamp + part2Ms,
      };
      saveStrictSession(next);
      return next;
    });
  }, []);

  const handleStrictAbandon = useCallback(() => {
    saveStrictSession(null);
    setStrictSession(null);
  }, []);

  // Flexible Mode handlers
  const handleSaveToSlot = useCallback(
    (slotIdx, onError) => {
      if (!activeSession || !selectedLevel) return false;

      const currentHash = activeSession.exam_hash || activeSession.exam?.exam_hash || activeSession.exam?.exam_id;
      const otherIdx = slotIdx === 0 ? 1 : 0;
      const otherSlot = slots[otherIdx];
      const otherHash = otherSlot?.exam_hash || otherSlot?.exam?.exam_hash || otherSlot?.exam?.exam_id;

      if (otherSlot && otherHash && otherHash === currentHash) {
        if (onError) onError(`This exam is already saved in Slot ${otherIdx + 1}. Each exam can only be saved in one slot.`);
        return false;
      }

      const updatedSession = {
        ...activeSession,
        exam_hash: currentHash,
        updatedAt: new Date().toISOString(),
      };
      const nextSlots = [...slots];
      nextSlots[slotIdx] = updatedSession;
      setSlots(nextSlots);
      saveSlots(selectedLevel, nextSlots);
      setActiveSession(updatedSession);
      setBoundSlotIdx(slotIdx);
      return true;
    },
    [activeSession, selectedLevel, slots]
  );

  const handleResumeSlot = (slotIdx) => {
    const slot = slots[slotIdx];
    if (!slot) return;
    setActiveSession(slot);
    setBoundSlotIdx(slotIdx);
    setErrorMsg('');
  };

  const handleDeleteSlot = (slotIdx) => {
    const nextSlots = [...slots];
    nextSlots[slotIdx] = null;
    setSlots(nextSlots);
    if (selectedLevel) saveSlots(selectedLevel, nextSlots);
    if (boundSlotIdx === slotIdx) {
      setBoundSlotIdx(null);
    }
  };

  const handleSelectAnswer = useCallback(
    (questionId, option) => {
      updateActiveSession((session) => ({
        ...session,
        answers: { ...(session.answers || {}), [questionId]: option },
        updatedAt: new Date().toISOString(),
      }));
    },
    [updateActiveSession]
  );

  const handleTickSecond = useCallback(
    (partKey) => {
      const field = partKey === 'part1' ? 'part1Remaining' : 'part2Remaining';
      updateActiveSession((session) => ({
        ...session,
        [field]: Math.max(0, (session[field] || 0) - 1),
      }));
    },
    [updateActiveSession]
  );

  const handleSubmitPart = useCallback(
    async (partKey) => {
      const flag = partKey === 'part1' ? 'part1Submitted' : 'part2Submitted';
      if (!isSignedIn && activeSession?.exam) {
        const partNum = partKey === 'part1' ? 1 : 2;
        updateActiveSession((session) => {
          const decodedExam = decodeGuestMockPart(session.exam, partNum);
          const nextScorecard = computeMockScorecard(decodedExam, session.answers || {});
          return {
            ...session,
            [flag]: true,
            exam: decodedExam,
            scorecard: nextScorecard,
            updatedAt: new Date().toISOString(),
          };
        });
        return;
      }
      const examLevel = activeSession?.exam?.level || selectedLevel;
      const p2Questions = partKey === 'part2' ? activeSession?.exam?.part2?.questions || [] : null;
      const result = await syncMockPartSubmit(
        examLevel,
        'flexible',
        partKey === 'part1' ? 1 : 2,
        activeSession?.answers || {}
      );
      if (!result.ok) return;

      updateActiveSession((session) => ({
        ...session,
        [flag]: true,
        exam: mergeCorrectAnswersIntoExam(session.exam, result.data?.correct_answers),
        scorecard: result.data?.scorecard || session.scorecard || null,
        remainingPart1Count: result.data?.remaining_part1_count ?? 0,
        remainingPart2Count: result.data?.remaining_part2_count ?? 0,
        updatedAt: new Date().toISOString(),
      }));
      if (partKey === 'part2' && p2Questions) {
        enrichPart2Review(p2Questions, (details) => {
          updateActiveSession((session) => ({
            ...session,
            exam: {
              ...session.exam,
              part2: {
                ...session.exam.part2,
                questions: (session.exam?.part2?.questions || []).map((q) => ({
                  ...q,
                  dialogue: details[q.id]?.dialogue ?? q.dialogue ?? [],
                  explanation: details[q.id]?.explanation ?? q.explanation ?? null,
                })),
              },
            },
          }));
        });
      }
    },
    [activeSession, enrichPart2Review, isSignedIn, selectedLevel, syncMockPartSubmit, updateActiveSession]
  );

  const handleSubmitAll = useCallback(async () => {
    if (!isSignedIn && activeSession?.exam) {
      updateActiveSession((session) => {
        const decodedExam = decodeGuestMockPart(session.exam, 'both');
        const nextScorecard = computeMockScorecard(decodedExam, session.answers || {});
        return {
          ...session,
          part1Submitted: true,
          part2Submitted: true,
          exam: decodedExam,
          scorecard: nextScorecard,
          updatedAt: new Date().toISOString(),
        };
      });
      return;
    }
    const examLevel = activeSession?.exam?.level || selectedLevel;
    const p2Questions = activeSession?.exam?.part2?.questions || [];
    const result = await syncMockPartSubmit(examLevel, 'flexible', 'both', activeSession?.answers || {});
    if (!result.ok) return;

    updateActiveSession((session) => ({
      ...session,
      part1Submitted: true,
      part2Submitted: true,
      exam: mergeCorrectAnswersIntoExam(session.exam, result.data?.correct_answers),
      scorecard: result.data?.scorecard || session.scorecard || null,
      updatedAt: new Date().toISOString(),
    }));
    if (p2Questions.length > 0) {
      enrichPart2Review(p2Questions, (details) => {
        updateActiveSession((session) => ({
          ...session,
          exam: {
            ...session.exam,
            part2: {
              ...session.exam.part2,
              questions: (session.exam?.part2?.questions || []).map((q) => ({
                ...q,
                dialogue: details[q.id]?.dialogue ?? q.dialogue ?? [],
                explanation: details[q.id]?.explanation ?? q.explanation ?? null,
              })),
            },
          },
        }));
      });
    }
  }, [activeSession, enrichPart2Review, selectedLevel, syncMockPartSubmit, updateActiveSession]);

  // 0. Strict Exam View (auto-resumes across tab close/reopen)
  if (strictSession?.exam) {
    return (
      <StrictMockExam
        strictSession={strictSession}
        submitError={errorMsg}
        isAdmin={Boolean(badgeStatus?.is_admin)}
        onSelectAnswer={handleStrictSelectAnswer}
        onAdvanceStage={handleStrictAdvanceStage}
        onStartListening={handleStrictStartListening}
        onAbandon={handleStrictAbandon}
      />
    );
  }

  // 1. Flexible Exam Page
  if (selectedLevel && activeSession?.exam) {
    return (
      <MockExamSheet
        exam={activeSession.exam}
        answers={activeSession.answers || {}}
        serverScorecard={activeSession.scorecard || null}
        submitError={errorMsg}
        part1Remaining={activeSession.part1Remaining}
        part2Remaining={activeSession.part2Remaining}
        part1Submitted={activeSession.part1Submitted}
        part2Submitted={activeSession.part2Submitted}
        slots={slots}
        boundSlotIdx={boundSlotIdx}
        onSelectAnswer={handleSelectAnswer}
        onTickSecond={handleTickSecond}
        onSubmitPart={handleSubmitPart}
        onSubmitAll={handleSubmitAll}
        onSaveToSlot={handleSaveToSlot}
        onBackToHub={() => {
          setErrorMsg('');
          setActiveSession(null);
        }}
      />
    );
  }

  // 2. Level Selector View (N1 -> N2 -> N3 -> N4 -> N5 -> Random)
  if (!selectedLevel) {
    return (
      <div className="max-w-[1440px] w-full mx-auto py-10 sm:py-24 px-4 md:px-8 text-center relative z-10 flex flex-col items-center">
        <Link
          href="/"
          className="mb-5 sm:mb-8 text-xs uppercase tracking-[0.2em] text-[var(--muted-text)] hover:text-[var(--foreground)] transition-colors"
        >
          ← Return to Dashboard
        </Link>

        <h1 className="text-3xl sm:text-5xl md:text-6xl font-bold mb-4 sm:mb-6 tracking-tight text-[var(--foreground)]">
          JLPT Mock Exam
        </h1>

        <div className="flex flex-wrap justify-center gap-5 w-full max-w-[1040px] mt-4">
          {MOCK_LEVELS.map((lvl) => (
            <button
              key={lvl.id}
              type="button"
              onClick={() => selectLevel(lvl.id)}
              className="mb-module mb-module-themed w-full sm:w-[236px] h-36 flex flex-col items-center justify-center group cursor-pointer transition-all px-4"
            >
              <span className="text-3xl font-bold text-[var(--foreground)] tracking-tight whitespace-nowrap">
                {lvl.id}
              </span>
              <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--muted-text)] mt-2.5 text-center leading-snug">
                {lvl.desc}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  // 3. Level Hub: 2 Modes (Flexible Save/Pause vs Strict Real Exam) + Saved Sessions Below
  return (
    <div className="max-w-4xl mx-auto py-8 sm:py-16 px-4 md:px-8 relative z-10">
      <div className="mb-6 sm:mb-10">
        <button
          type="button"
          onClick={() => selectLevel(null)}
          className="text-xs uppercase tracking-[0.2em] text-[var(--muted-text)] hover:text-[var(--foreground)] transition-colors cursor-pointer"
        >
          ← Select Different Level
        </button>
      </div>

      <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold text-[var(--foreground)] mb-6 sm:mb-8">
        {selectedLevel} Mock Exam
      </h1>

      {errorMsg && (
        <div className="mb-6 p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-red-400 text-sm">
          {errorMsg}
        </div>
      )}

      <div className={`grid grid-cols-1 ${selectedLevel !== 'Random' ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-6 mb-12`}>
        <div className="mb-card mb-card-static rounded-2xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-[var(--foreground)]">Flexible Mode</h2>
            <p className="text-xs text-[var(--muted-text)] leading-relaxed">
              Save progress to a slot, pause timers anytime, and choose Part 1 or Part 2 in any order.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(generatingMode)}
            onClick={() => handleGenerateNewExam('flexible')}
            className="w-full py-3.5 rounded-full border border-[var(--strong-border)] bg-[var(--card-bg)] text-[var(--foreground)] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] text-xs font-bold uppercase tracking-[0.18em] transition-all cursor-pointer disabled:opacity-50"
          >
            {generatingMode === 'flexible' ? 'Starting...' : 'Start Exam'}
          </button>
        </div>

        <div className="mb-card mb-card-static rounded-2xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-[var(--foreground)]">Strict Exam Mode</h2>
            <p className="text-xs text-[var(--muted-text)] leading-relaxed">
              No saving or pausing. Wall-clock timers keep running even if you close the tab, with an official break before Listening.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(generatingMode)}
            onClick={() => handleGenerateNewExam('strict')}
            className="w-full py-3.5 rounded-full border border-[var(--strong-border)] bg-[var(--card-bg)] text-[var(--foreground)] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] text-xs font-bold uppercase tracking-[0.18em] transition-all cursor-pointer disabled:opacity-50"
          >
            {generatingMode === 'strict' ? 'Starting...' : 'Start Exam'}
          </button>
        </div>

        {selectedLevel !== 'Random' && (() => {
          const lvlProg = badgeStatus?.progress?.[selectedLevel] || {};
          const reqPasses = lvlProg.required_passes || (selectedLevel === 'N1' ? 3 : 2);
          const curPasses = lvlProg.consecutive_passes || 0;
          const isEarned = Boolean(lvlProg.badge_earned);
          const activeAtt = badgeStatus?.active_attempt;
          const cdMs = badgeStatus?.global_cooldown_until ? Math.max(0, Date.parse(badgeStatus.global_cooldown_until) - nowTick) : 0;
          const cdMin = Math.floor(cdMs / 60000);
          const cdSec = Math.floor((cdMs % 60000) / 1000);

          return (
            <div className="mb-card mb-card-static rounded-2xl p-6 flex flex-col justify-between gap-5 border border-[var(--heading-color)]/40">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold text-[var(--heading-color)]">Badge Exam</h2>
                  <span className="px-2.5 py-0.5 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] text-[11px] font-bold font-mono text-[var(--foreground)]">
                    {isEarned ? 'EARNED' : `${curPasses} / ${reqPasses}`}
                  </span>
                </div>
                <p className="text-xs text-[var(--muted-text)] leading-relaxed">
                  Pass <strong>{reqPasses} consecutive</strong> strict exams to earn the <strong>JLPT {selectedLevel}</strong> Rank Badge. Failing resets your streak to 0; submitting below 90% triggers a 1-hour wait.
                </p>
              </div>

              {!isSignedIn ? (
                <Link
                  href="/login"
                  className="w-full py-3.5 rounded-full border border-[var(--strong-border)] bg-[var(--card-bg)] text-[var(--muted-text)] text-center text-xs font-bold uppercase tracking-[0.18em]"
                >
                  Sign In for Badge Exam
                </Link>
              ) : isEarned ? (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-[var(--heading-color)] leading-snug font-medium">
                    You already hold the JLPT {selectedLevel} Badge, so you cannot take this Badge Exam again. Try Strict Exam Mode or Flexible Practice instead.
                  </p>
                  <button
                    type="button"
                    disabled
                    className="w-full py-3.5 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--muted-text)] text-xs font-bold uppercase tracking-[0.18em] cursor-not-allowed opacity-70"
                  >
                    Badge Completed
                  </button>
                </div>
              ) : activeAtt ? (
                <button
                  type="button"
                  onClick={handleResumeActiveBadgeExam}
                  className="w-full py-3.5 rounded-full border border-[var(--heading-color)] bg-[var(--heading-color)] text-[var(--background)] text-xs font-bold uppercase tracking-[0.18em] transition-all cursor-pointer"
                >
                  Resume {activeAtt.level} Badge Exam
                </button>
              ) : cdMs > 0 ? (
                <div className="space-y-2">
                  <p className="text-[11px] text-red-500 dark:text-red-400 leading-snug font-medium">
                    Due to early exit in previous exam you started, you have been placed in a rate limit. Please wait {Math.max(1, Math.ceil(cdMs / 60000))} minutes before starting next.
                  </p>
                  <button
                    type="button"
                    disabled
                    className="w-full py-3.5 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--muted-text)] text-xs font-bold uppercase tracking-[0.18em] cursor-not-allowed opacity-70"
                  >
                    Rate Limit {String(cdMin).padStart(2, '0')}:{String(cdSec).padStart(2, '0')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => handleStartBadgeExam(selectedLevel)}
                  className="w-full py-3.5 rounded-full border border-[var(--strong-border)] bg-[var(--card-bg)] text-[var(--foreground)] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] text-xs font-bold uppercase tracking-[0.18em] transition-all cursor-pointer disabled:opacity-50"
                >
                  {generatingMode === 'badge' ? 'Starting...' : 'Start Badge Exam'}
                </button>
              )}
            </div>
          );
        })()}
      </div>

      {/* Saved Sessions Section (Flexible Mode only) */}
      <section className="mb-card mb-card-static rounded-2xl p-6 sm:p-8 flex flex-col gap-5">
        <h2 className="text-sm uppercase tracking-[0.2em] text-[var(--muted-text)] border-b border-[var(--strong-border)] pb-4">
          Saved Sessions
        </h2>
        <p className="text-[12px] text-[var(--muted-text)] italic -mt-2">
          Mid-exam saves are stored locally in this browser. Each exam can only be saved in one slot.
        </p>

        <div className="flex flex-col gap-4">
          {[0, 1].map((idx) => {
            const slot = slots[idx];
            if (!slot) {
              return (
                <div
                  key={idx}
                  className="px-6 py-5 border border-[var(--strong-border)] rounded-lg flex items-center text-[var(--muted-text)] text-sm italic opacity-70"
                >
                  Slot {idx + 1} is empty
                </div>
              );
            }

            const p1Total = slot.exam?.part1?.questions?.length || 0;
            const p2Total = slot.exam?.part2?.questions?.length || 0;
            const answered = Object.keys(slot.answers || {}).length;
            const dateObj = slot.updatedAt ? new Date(slot.updatedAt) : null;

            return (
              <div
                key={idx}
                className="px-4 sm:px-6 py-4 sm:py-5 border border-[var(--strong-border)] bg-[var(--surface)] backdrop-blur-md rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 hover:border-[var(--foreground)] transition-colors"
              >
                <div className="flex flex-col gap-1">
                  <span className="text-[var(--foreground)] text-lg font-medium">
                    Slot {idx + 1}
                  </span>
                  {dateObj && (
                    <span className="text-xs text-[var(--muted-text)]">
                      {dateObj.toLocaleDateString()} {dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-4 sm:gap-6">
                  <div className="text-left sm:text-right flex flex-col gap-0.5">
                    <span className="text-xs text-[var(--muted-text)] uppercase tracking-wider">Progress</span>
                    <span className="text-[var(--foreground)] text-base font-mono">
                      {answered} / {p1Total + p2Total}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleResumeSlot(idx)}
                      className="px-6 py-2 rounded-full border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-xs uppercase tracking-wider transition-all cursor-pointer"
                    >
                      Resume
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSlot(idx)}
                      className="w-8 h-8 flex items-center justify-center rounded-full text-[var(--muted-text)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors cursor-pointer"
                      title="Delete Session"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
