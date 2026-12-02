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
} from '../utils/mockExamStorage';
import { getAuthHeaders } from '@/features/practice/services/deckCacheService';

export default function MockExamClient() {
  const [selectedLevel, setSelectedLevel] = useState(null);
  const [slots, setSlots] = useState([null, null]);
  const [activeSession, setActiveSession] = useState(null);
  const [boundSlotIdx, setBoundSlotIdx] = useState(null);
  const [strictSession, setStrictSession] = useState(null);
  const [generatingMode, setGeneratingMode] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSignedIn, setIsSignedIn] = useState(false);

  useEffect(() => {
    getAuthHeaders().then((h) => setIsSignedIn(Boolean(h?.Authorization))).catch(() => {});
  }, []);

  // Auto-resume any active Strict Exam even if tab was closed and reopened
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STRICT_STORAGE_KEY);
      if (raw) {
        const parsed = reconcileStrictDeadlines(JSON.parse(raw));
        if (parsed?.exam) {
          saveStrictSession(parsed);
          setStrictSession(parsed);
          setSelectedLevel(parsed.level || parsed.exam.level || 'N1');
        }
      }
    } catch {
      localStorage.removeItem(STRICT_STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    if (!selectedLevel) return;
    setSlots(loadSlots(selectedLevel));
    setActiveSession(null);
    setBoundSlotIdx(null);
    setErrorMsg('');
  }, [selectedLevel]);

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

  const syncMockPartSubmit = useCallback(async (level, mode, part) => {
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      if (!headers.Authorization) return;
      await fetch('/api/mock-exam/submit-part', {
        method: 'POST',
        headers,
        body: JSON.stringify({ level, mode, part }),
      });
    } catch (err) {
      console.warn('Mock exam part sync failed:', err);
    }
  }, []);

  const handleGenerateNewExam = async (mode = 'flexible') => {
    if (!selectedLevel) return;
    setGeneratingMode(mode);
    setErrorMsg('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/mock-exam/generate?level=${encodeURIComponent(selectedLevel)}&mode=${encodeURIComponent(mode)}`,
        { headers }
      );
      if (!res.ok) throw new Error(`Failed to generate mock exam (${res.status})`);
      const exam = await res.json();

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
      saveStrictSession(next);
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

  const handleStrictAdvanceStage = useCallback((targetStage, timestamp = Date.now()) => {
    let part2QuestionsForReview = null;
    setStrictSession((prev) => {
      if (!prev) return prev;
      const breakMs = (prev.exam?.config?.break_min || 15) * 60 * 1000;
      const next = { ...prev, stage: targetStage };

      if (targetStage === 'break') {
        next.breakDeadline = timestamp + breakMs;
      } else if (targetStage === 'part2') {
        next.part2Deadline = null;
        next.listeningStartedAt = null;
      } else if (targetStage === 'finished') {
        part2QuestionsForReview = prev.exam?.part2?.questions || [];
      }
      saveStrictSession(next);
      return next;
    });

    if (targetStage === 'finished') {
      syncMockPartSubmit(strictSession?.level || selectedLevel, 'strict', 'both');
    }
    if (targetStage === 'finished' && part2QuestionsForReview) {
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
  }, [enrichPart2Review]);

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
    (partKey) => {
      const flag = partKey === 'part1' ? 'part1Submitted' : 'part2Submitted';
      let p2Questions = null;
      let examLevel = selectedLevel;
      updateActiveSession((session) => {
        examLevel = session.exam?.level || selectedLevel;
        if (partKey === 'part2') p2Questions = session.exam?.part2?.questions || [];
        return {
          ...session,
          [flag]: true,
          updatedAt: new Date().toISOString(),
        };
      });
      syncMockPartSubmit(examLevel, 'flexible', partKey === 'part1' ? 1 : 2);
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
    [updateActiveSession, enrichPart2Review]
  );

  const handleSubmitAll = useCallback(() => {
    let p2Questions = null;
    let examLevel = selectedLevel;
    updateActiveSession((session) => {
      examLevel = session.exam?.level || selectedLevel;
      p2Questions = session.exam?.part2?.questions || [];
      return {
        ...session,
        part1Submitted: true,
        part2Submitted: true,
        updatedAt: new Date().toISOString(),
      };
    });
    syncMockPartSubmit(examLevel, 'flexible', 'both');
    if (p2Questions) {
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
  }, [updateActiveSession, enrichPart2Review]);

  // 0. Strict Exam View (auto-resumes across tab close/reopen)
  if (strictSession?.exam) {
    return (
      <StrictMockExam
        strictSession={strictSession}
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
        onBackToHub={() => setActiveSession(null)}
      />
    );
  }

  // 2. Level Selector View (N1 -> N2 -> N3 -> N4 -> N5 -> Random)
  if (!selectedLevel) {
    return (
      <div className="max-w-[1440px] w-full mx-auto py-24 px-4 md:px-8 text-center relative z-10 flex flex-col items-center">
        <Link
          href="/"
          className="mb-8 text-xs uppercase tracking-[0.2em] text-[var(--muted-text)] hover:text-[var(--foreground)] transition-colors"
        >
          ← Return to Dashboard
        </Link>

        <h1 className="text-4xl sm:text-5xl md:text-6xl font-bold mb-6 tracking-tight text-[var(--foreground)]">
          JLPT Mock Exam
        </h1>

        <p className="text-xs tracking-wide px-4 py-1.5 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--muted-text)] mb-12">
          {isSignedIn
            ? 'Live Mode: Full access unlocked — Complete both sections to unlock a fresh randomized exam'
            : 'Demo Mode: Limited to 30-question demo set per module — Sign in to unlock all full exams'}
        </p>

        <div className="flex flex-wrap justify-center gap-5 w-full max-w-5xl">
          {MOCK_LEVELS.map((lvl) => (
            <button
              key={lvl.id}
              type="button"
              onClick={() => setSelectedLevel(lvl.id)}
              className="mb-module w-full max-w-[260px] sm:w-[220px] h-32 flex flex-col items-center justify-center cursor-pointer transition-all px-4"
            >
              <span className="text-3xl font-bold text-[var(--foreground)] tracking-tight">
                {lvl.id}
              </span>
              <span className="text-[11px] uppercase tracking-[0.18em] text-[var(--muted-text)] mt-2">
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
    <div className="max-w-4xl mx-auto py-16 px-4 md:px-8 relative z-10">
      <div className="mb-10">
        <button
          type="button"
          onClick={() => setSelectedLevel(null)}
          className="text-xs uppercase tracking-[0.2em] text-[var(--muted-text)] hover:text-[var(--foreground)] transition-colors cursor-pointer"
        >
          ← Select Different Level
        </button>
      </div>

      <h1 className="text-4xl md:text-5xl font-bold text-[var(--foreground)] mb-4">
        {selectedLevel} Mock Exam
      </h1>
      <p className="text-xs tracking-wide text-[var(--muted-text)] mb-8">
        {isSignedIn
          ? 'Live Mode: Full access unlocked — Exam locks to your active set until both Part 1 and Part 2 are submitted.'
          : 'Demo Mode: Limited to the 30-question set per module — Sign in to unlock full randomized mock exams.'}
      </p>

      {errorMsg && (
        <div className="mb-6 p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-red-400 text-sm">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-12">
        <div className="mb-card rounded-2xl p-6 flex flex-col justify-between gap-5">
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
            className="w-full py-3.5 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-bold uppercase tracking-[0.18em] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
          >
            {generatingMode === 'flexible' ? 'Starting...' : 'Start Exam'}
          </button>
        </div>

        <div className="mb-card rounded-2xl p-6 flex flex-col justify-between gap-5">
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
            className="w-full py-3.5 rounded-full border border-[var(--strong-border)] hover:border-[var(--foreground)] text-[var(--foreground)] text-xs font-bold uppercase tracking-[0.18em] transition-colors cursor-pointer disabled:opacity-50"
          >
            {generatingMode === 'strict' ? 'Starting...' : 'Start Exam'}
          </button>
        </div>
      </div>

      {/* Saved Sessions Section (Flexible Mode only) */}
      <section className="flex flex-col gap-5">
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
                className="px-6 py-5 border border-[var(--strong-border)] bg-[var(--surface)] backdrop-blur-md rounded-lg flex flex-wrap items-center justify-between gap-4 hover:border-[var(--foreground)] transition-colors"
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

                <div className="flex items-center gap-6">
                  <div className="text-right flex flex-col gap-0.5">
                    <span className="text-xs text-[var(--muted-text)] uppercase tracking-wider">Progress</span>
                    <span className="text-[var(--foreground)] text-base font-mono">
                      {answered} / {p1Total + p2Total}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleResumeSlot(idx)}
                      className="px-6 py-2 bg-[var(--foreground)] text-[var(--background)] rounded-full text-xs uppercase tracking-wider hover:opacity-80 transition-colors cursor-pointer"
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
