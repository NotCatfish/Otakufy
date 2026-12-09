"use client";

import React, { useEffect, useState } from 'react';
import { Clock, Coffee, Play, Eye, XCircle } from 'lucide-react';
import ContinuousListeningBar from './ContinuousListeningBar';
import { MockExamPaperSections, MockExamScorecard } from './MockExamSharedUI';
import { computeMockScorecard, formatTimer } from '../utils/mockScoring';
import { buildNumberedMondaiGroups } from '../utils/mockExamFormatters';

export default function StrictMockExam({
  strictSession,
  submitError = '',
  onSelectAnswer,
  onAdvanceStage,
  onStartListening,
  onAbandon,
}) {
  const [now, setNow] = useState(() => Date.now());
  const [reviewPart, setReviewPart] = useState('part1');
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [activeQuestionId, setActiveQuestionId] = useState(null);

  const { exam, answers, stage, part1Deadline, breakDeadline, part2Deadline, listeningStartedAt } = strictSession;
  const p2Questions = exam?.part2?.questions || [];

  // Wall-clock tick every 1s
  useEffect(() => {
    if (stage === 'finished') return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [stage]);

  // Auto-advance when wall-clock deadline passes (even after tab reopen)
  useEffect(() => {
    if (stage === 'part1' && part1Deadline && now >= part1Deadline) {
      onAdvanceStage('break', part1Deadline);
    } else if (stage === 'break' && breakDeadline && now >= breakDeadline) {
      onAdvanceStage('part2', breakDeadline);
    } else if (stage === 'part2' && part2Deadline && now >= part2Deadline) {
      onAdvanceStage('finished', part2Deadline);
    }
  }, [stage, now, part1Deadline, breakDeadline, part2Deadline, onAdvanceStage]);

  // Audio preloading & sequential decoding is handled by ContinuousListeningBar

  // BREAK SCREEN
  if (stage === 'break') {
    const breakRemaining = Math.max(0, Math.ceil(((breakDeadline || now) - now) / 1000));
    const breakMin = exam?.config?.break_min || 15;

    return (
      <div className="max-w-xl mx-auto py-28 px-4 text-center relative z-10 flex flex-col items-center gap-6">
        <div className="w-14 h-14 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] flex items-center justify-center text-[var(--theme-color,#F59E0B)]">
          <Coffee size={24} />
        </div>
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-[var(--foreground)]">Official Break ({breakMin} min)</h1>
          <p className="text-sm text-[var(--muted-text)]">
            Part 1 is locked. Part 2 (Listening) will start automatically when the break ends, or you can skip the break now.
          </p>
        </div>

        <div className="px-8 py-4 rounded-2xl border border-[var(--strong-border)] bg-[var(--surface)] font-mono text-4xl font-bold text-[var(--foreground)]">
          {formatTimer(breakRemaining)}
        </div>

        <button
          type="button"
          onClick={() => onAdvanceStage('part2', Date.now())}
          className="px-7 py-3.5 rounded-full border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-xs font-bold uppercase tracking-[0.2em] transition-all inline-flex items-center gap-2 cursor-pointer"
        >
          <Play size={14} />
          <span>Skip Break & Start Part 2</span>
        </button>
      </div>
    );
  }

  const isFinished = stage === 'finished';
  const activeViewPart = isFinished ? reviewPart : stage;
  const isPart1 = activeViewPart === 'part1';
  const partData = isPart1 ? exam.part1 : exam.part2;
  const questions = partData?.questions || [];
  const answeredCount = questions.filter((q) => Boolean(answers[q.id])).length;
  const activeDeadline = isPart1 ? part1Deadline : part2Deadline;
  const remainingSec = activeDeadline
    ? Math.max(0, Math.ceil((activeDeadline - now) / 1000))
    : stage === 'part2'
    ? exam?.part2?.time_limit_seconds || 2400
    : 0;

  const scorecard = isFinished ? (strictSession.scorecard || computeMockScorecard(exam, answers)) : null;
  const mondaiGroups = buildNumberedMondaiGroups(questions);

  return (
    <div className="max-w-4xl mx-auto px-4 pb-24 pt-6 relative z-10">
      {/* Fixed Top Control Bar (NO Save, NO Pause, anchored below navbar across Part 1 & Part 2) */}
      <div className="fixed top-20 left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-4xl z-40 rounded-2xl border border-[var(--strong-border)] bg-[var(--background)]/92 backdrop-blur-md px-5 py-3.5 shadow-lg flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="px-3 py-1 rounded-full border border-red-500/40 bg-red-500/10 text-red-400 text-[11px] font-bold uppercase tracking-[0.15em]">
            Strict Exam
          </span>
          <span className="text-xs font-mono text-[var(--muted-text)]">
            <span className="text-[var(--foreground)] font-bold">{answeredCount}</span> / {questions.length} Answered
          </span>
        </div>

        {!isFinished && (
          <div
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border font-mono text-sm font-semibold ${
              remainingSec <= 300
                ? 'border-red-500/60 text-red-400 bg-red-500/10'
                : 'border-[var(--strong-border)] text-[var(--foreground)] bg-[var(--surface)]'
            }`}
          >
            <Clock size={14} />
            <span>{formatTimer(remainingSec)}</span>
          </div>
        )}

        <div className="flex items-center gap-3">
          {!isFinished ? (
            <>
              {!confirmAbandon ? (
                <button
                  type="button"
                  onClick={() => setConfirmAbandon(true)}
                  className="px-4 py-2 rounded-full border border-[var(--strong-border)] text-xs uppercase tracking-[0.15em] text-[var(--muted-text)] hover:text-red-400 hover:border-red-400/50 transition-colors cursor-pointer"
                >
                  Quit
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onAbandon}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-red-500 bg-red-500/15 text-red-400 text-xs font-bold uppercase tracking-[0.12em] cursor-pointer"
                >
                  <XCircle size={13} />
                  <span>Confirm Quit</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onAdvanceStage(stage === 'part1' ? 'break' : 'finished', Date.now())}
                className="px-5 py-2 rounded-full border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-xs font-bold uppercase tracking-[0.15em] transition-all cursor-pointer"
              >
                {stage === 'part1' ? 'Submit Part 1' : 'Submit Exam'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onAbandon}
              className="px-5 py-2 rounded-full border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-xs font-bold uppercase tracking-[0.15em] transition-all cursor-pointer"
            >
              Finish & Exit
            </button>
          )}
        </div>
      </div>
      <div className="h-24" />

      {submitError && (
        <div className="mb-6 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          {submitError}
        </div>
      )}

      {/* Final Scorecard + Part 1 / Part 2 Review Tabs */}
      {isFinished && scorecard && (
        <div className="space-y-6 mb-10">
          <MockExamScorecard
            scorecard={scorecard}
            title={`Final Strict Exam Scorecard (${exam.level})`}
            subtitle={`Pass requirement: ${scorecard.passTotal} / 180 total and sectional minimums`}
          />

          <div className="flex gap-3">
            {['part1', 'part2'].map((pKey) => (
              <button
                key={pKey}
                type="button"
                onClick={() => setReviewPart(pKey)}
                className={`flex-1 py-3 rounded-full border text-xs font-bold uppercase tracking-[0.18em] inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  reviewPart === pKey
                    ? 'bg-[var(--foreground)] text-[var(--background)] border-[var(--foreground)]'
                    : 'border-[var(--strong-border)] text-[var(--muted-text)] hover:text-[var(--foreground)]'
                }`}
              >
                <Eye size={14} />
                <span>{pKey === 'part1' ? 'Review Part 1 (Written)' : 'Review Part 2 (Listening)'}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Part Title */}
      <div className="mb-10 text-center border-b border-[var(--strong-border)] pb-6">
        <h1 className="text-2xl md:text-3xl font-semibold text-[var(--foreground)] tracking-tight">
          {partData?.title}
        </h1>
      </div>

      {/* Continuous JLPT Listening Bar (Strict: Locked once started) */}
      {activeViewPart === 'part2' && !isFinished && (
        <ContinuousListeningBar
          questions={p2Questions}
          mode="strict"
          timeLimitSeconds={exam?.part2?.time_limit_seconds || 3300}
          isSubmitted={isFinished}
          startedAt={listeningStartedAt || null}
          onStart={() => {
            if (onStartListening) onStartListening(Date.now());
          }}
          onActiveQuestionChange={(qId) => setActiveQuestionId(qId)}
          onComplete={() => {
            if (!isFinished) onAdvanceStage('finished', Date.now());
          }}
        />
      )}

      {/* Scrollable Mondai Sections */}
      <MockExamPaperSections
        mondaiGroups={mondaiGroups}
        activePart={activeViewPart}
        answers={answers}
        isSubmitted={isFinished}
        activeQuestionId={activeQuestionId}
        onSelectAnswer={onSelectAnswer}
      />
    </div>
  );
}
