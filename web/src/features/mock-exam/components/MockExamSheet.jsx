"use client";

import React, { useEffect, useState } from 'react';
import { Clock, ArrowLeft, CheckCircle2, Bookmark, Award, FileText, Headphones, Play, Eye } from 'lucide-react';
import ContinuousListeningBar from './ContinuousListeningBar';
import { computeMockScorecard, formatTimer } from '../utils/mockScoring';
import { JLPT_MONDAI_META } from '../config/jlptPaperSections';
import { renderPaperText, groupByMondai } from '../utils/mockExamFormatters';

export default function MockExamSheet({
  exam,
  answers,
  part1Remaining,
  part2Remaining,
  part1Submitted,
  part2Submitted,
  slots,
  boundSlotIdx,
  onSelectAnswer,
  onTickSecond,
  onSubmitPart,
  onSaveToSlot,
  onBackToHub,
}) {
  const [activePart, setActivePart] = useState(null); // null = vertical Part 1 / Part 2 chooser, 'part1' | 'part2' = strict single part
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');
  const [listeningActive, setListeningActive] = useState(false);
  const [listeningPaused, setListeningPaused] = useState(false);
  const [activeQuestionId, setActiveQuestionId] = useState(null);

  const p1Questions = exam?.part1?.questions || [];
  const p2Questions = exam?.part2?.questions || [];
  const currentHash = exam?.exam_hash || exam?.exam_id;

  useEffect(() => {
    setListeningActive(false);
    setListeningPaused(false);
    setActiveQuestionId(null);
  }, [activePart, currentHash]);

  // Tick ONLY the currently open, unsubmitted part (Part 2 waits for Play click and respects Pause)
  useEffect(() => {
    if (!activePart) return;
    const isSubmitted = activePart === 'part1' ? part1Submitted : part2Submitted;
    if (isSubmitted) return;
    if (activePart === 'part2' && (!listeningActive || listeningPaused)) return;
    const timer = setInterval(() => {
      onTickSecond(activePart);
    }, 1000);
    return () => clearInterval(timer);
  }, [activePart, part1Submitted, part2Submitted, listeningActive, listeningPaused, onTickSecond]);

  // Auto-submit if active part timer hits 0
  useEffect(() => {
    if (!part1Submitted && part1Remaining === 0 && p1Questions.length > 0) {
      onSubmitPart('part1');
    }
  }, [part1Remaining, part1Submitted, p1Questions.length, onSubmitPart]);

  useEffect(() => {
    if (!part2Submitted && part2Remaining === 0 && p2Questions.length > 0) {
      onSubmitPart('part2');
    }
  }, [part2Remaining, part2Submitted, p2Questions.length, onSubmitPart]);

  // Audio preloading & sequential decoding is handled by ContinuousListeningBar

  const handlePickSlot = (slotIdx) => {
    setSaveError('');
    setSaveSuccess('');
    const ok = onSaveToSlot(slotIdx, (errMsg) => setSaveError(errMsg));
    if (ok) {
      setSaveSuccess(`Saved exam to Slot ${slotIdx + 1}.`);
      setTimeout(() => {
        setShowSaveModal(false);
        setSaveSuccess('');
      }, 700);
    }
  };

  const scorecard = computeMockScorecard(exam, answers);
  const part1Sections = scorecard ? scorecard.sections.slice(0, scorecard.mode === '2sec' ? 1 : 2) : [];
  const part2Section = scorecard ? scorecard.sections[scorecard.sections.length - 1] : null;
  const p1RawCorrect = part1Sections.reduce((sum, s) => sum + s.raw.correct, 0);
  const p1RawTotal = part1Sections.reduce((sum, s) => sum + s.raw.total, 0);
  const p1Scaled = part1Sections.reduce((sum, s) => sum + s.score, 0);
  const p1MaxScaled = part1Sections.reduce((sum, s) => sum + s.max, 0);

  const saveModal = showSaveModal && (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
      onClick={() => setShowSaveModal(false)}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[var(--strong-border)] bg-[var(--background)] p-6 space-y-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <h3 className="text-lg font-semibold text-[var(--foreground)]">Save Mock Exam</h3>
          <p className="text-xs text-[var(--muted-text)] mt-1">
            Saves Part 1, Part 2, all answers, and both timers. Each exam can only be saved in one slot.
          </p>
        </div>

        {saveError && (
          <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-red-400 text-xs">
            {saveError}
          </div>
        )}
        {saveSuccess && (
          <div className="p-3 rounded-lg border border-green-500/40 bg-green-500/10 text-green-400 text-xs">
            {saveSuccess}
          </div>
        )}

        <div className="space-y-3">
          {[0, 1].map((slotIdx) => {
            const slot = slots[slotIdx];
            const otherIdx = slotIdx === 0 ? 1 : 0;
            const otherHash = slots[otherIdx]?.exam_hash || slots[otherIdx]?.exam?.exam_hash || slots[otherIdx]?.exam?.exam_id;
            const lockedByOther = Boolean(slots[otherIdx] && otherHash && otherHash === currentHash);
            const isBoundHere = boundSlotIdx === slotIdx;

            return (
              <button
                key={slotIdx}
                type="button"
                disabled={lockedByOther}
                onClick={() => handlePickSlot(slotIdx)}
                className={`w-full px-4 py-3.5 rounded-xl border text-left flex items-center justify-between transition-all ${
                  lockedByOther
                    ? 'border-[var(--strong-border)]/40 text-[var(--muted-text)]/40 cursor-not-allowed'
                    : isBoundHere
                    ? 'border-[var(--foreground)] bg-[var(--surface)] text-[var(--foreground)] cursor-pointer'
                    : 'border-[var(--strong-border)] hover:border-[var(--foreground)] text-[var(--foreground)] cursor-pointer'
                }`}
              >
                <div>
                  <div className="text-sm font-semibold">Slot {slotIdx + 1}</div>
                  <div className="text-xs text-[var(--muted-text)]">
                    {lockedByOther
                      ? `Locked (Already saved in Slot ${otherIdx + 1})`
                      : isBoundHere
                      ? 'Currently bound — click to update'
                      : slot
                      ? 'Occupied — click to overwrite'
                      : 'Empty slot'}
                  </div>
                </div>
                <span className="text-xs uppercase tracking-wider font-semibold">
                  {lockedByOther ? 'Locked' : 'Save'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowSaveModal(false)}
            className="px-4 py-2 rounded-full border border-[var(--strong-border)] text-xs uppercase tracking-wider text-[var(--muted-text)] hover:text-[var(--foreground)] cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );

  // VIEW A: Vertical Part 1 & Part 2 Overview Page
  if (!activePart) {
    return (
      <div className="max-w-3xl mx-auto px-4 pb-24 pt-10 relative z-10">
        {saveModal}

        <div className="flex items-center justify-between mb-10">
          <button
            type="button"
            onClick={onBackToHub}
            className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-[var(--muted-text)] hover:text-[var(--foreground)] transition-colors cursor-pointer"
          >
            <ArrowLeft size={15} />
            <span>Back</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSaveError('');
              setSaveSuccess('');
              setShowSaveModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[var(--strong-border)] hover:border-[var(--foreground)] text-xs font-semibold uppercase tracking-[0.15em] text-[var(--foreground)] transition-colors cursor-pointer"
          >
            <Bookmark size={13} />
            <span>{boundSlotIdx !== null ? `Saved (Slot ${boundSlotIdx + 1})` : 'Save Exam'}</span>
          </button>
        </div>

        <h1 className="text-3xl md:text-4xl font-bold text-[var(--foreground)] mb-8">
          {exam.level} Mock Exam
        </h1>

        {/* Overall 0-180 Scorecard once both parts are submitted */}
        {part1Submitted && part2Submitted && scorecard && (
          <div className="rounded-2xl border border-[var(--strong-border)] bg-[var(--surface)]/70 p-6 md:p-8 space-y-6 mb-8">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--strong-border)] pb-4">
              <div className="flex items-center gap-3">
                <Award size={22} className="text-[var(--theme-color,#F59E0B)]" />
                <div>
                  <h3 className="text-lg font-semibold text-[var(--foreground)]">Final JLPT Scorecard</h3>
                  <p className="text-xs text-[var(--muted-text)]">
                    Pass mark: {scorecard.passTotal} / 180 + sectional minimums
                  </p>
                </div>
              </div>
              <div className="text-right">
                <div className="text-3xl font-bold font-mono text-[var(--foreground)]">
                  {scorecard.totalScore} <span className="text-base font-normal text-[var(--muted-text)]">/ 180</span>
                </div>
                <span className={`text-xs font-bold uppercase tracking-[0.2em] ${scorecard.passed ? 'text-green-400' : 'text-red-400'}`}>
                  {scorecard.passed ? 'PASS' : 'FAIL'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {scorecard.sections.map((sec, idx) => (
                <div key={idx} className="rounded-xl border border-[var(--strong-border)] bg-[var(--background)]/70 p-4 space-y-1">
                  <div className="text-xs text-[var(--muted-text)]">{sec.label}</div>
                  <div className="text-2xl font-bold font-mono text-[var(--foreground)]">
                    {sec.score} <span className="text-xs font-normal text-[var(--muted-text)]">/ {sec.max}</span>
                  </div>
                  <div className="text-[11px] text-[var(--muted-text)]">
                    Raw: {sec.raw.correct} / {sec.raw.total} • Min: {sec.min}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Vertical Part 1 & Part 2 Cards */}
        <div className="flex flex-col gap-6">
          {/* Part 1: Written */}
          <div className="mb-card rounded-2xl p-6 md:p-7 flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-[var(--theme-color,#F59E0B)]">
                  <FileText size={15} />
                  Part 1
                </span>
                <h2 className="text-xl md:text-2xl font-semibold text-[var(--foreground)]">
                  Written (Language Knowledge & Reading)
                </h2>
              </div>

              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[var(--strong-border)] bg-[var(--background)]/60 text-xs font-mono text-[var(--foreground)]">
                <Clock size={13} />
                {part1Submitted ? 'Completed' : formatTimer(part1Remaining)}
              </span>
            </div>

            {part1Submitted && (
              <div className="rounded-xl border border-[var(--strong-border)] bg-[var(--background)]/70 px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-sm">
                <span className="font-mono font-bold text-[var(--foreground)]">
                  Score: {p1Scaled} / {p1MaxScaled}
                </span>
                <span className="text-xs text-[var(--muted-text)]">
                  Correct: {p1RawCorrect} / {p1RawTotal}
                  {scorecard?.mode === '3sec' && part1Sections.length === 2
                    ? ` (Lang ${part1Sections[0].score}/60 • Reading ${part1Sections[1].score}/60)`
                    : ''}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => setActivePart('part1')}
              className="w-full py-3.5 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-bold uppercase tracking-[0.2em] hover:opacity-90 transition-opacity inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {part1Submitted ? <Eye size={15} /> : <Play size={14} />}
              <span>
                {part1Submitted
                  ? 'Review Part 1'
                  : part1Remaining < (exam.part1?.time_limit_seconds || 0)
                  ? 'Resume Part 1'
                  : 'Start Part 1'}
              </span>
            </button>
          </div>

          {/* Part 2: Listening */}
          <div className="mb-card rounded-2xl p-6 md:p-7 flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-[var(--theme-color,#F59E0B)]">
                  <Headphones size={15} />
                  Part 2
                </span>
                <h2 className="text-xl md:text-2xl font-semibold text-[var(--foreground)]">
                  Listening Comprehension
                </h2>
              </div>

              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[var(--strong-border)] bg-[var(--background)]/60 text-xs font-mono text-[var(--foreground)]">
                <Clock size={13} />
                {part2Submitted ? 'Completed' : formatTimer(part2Remaining)}
              </span>
            </div>

            {part2Submitted && part2Section && (
              <div className="rounded-xl border border-[var(--strong-border)] bg-[var(--background)]/70 px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-sm">
                <span className="font-mono font-bold text-[var(--foreground)]">
                  Score: {part2Section.score} / 60
                </span>
                <span className="text-xs text-[var(--muted-text)]">
                  Correct: {part2Section.raw.correct} / {part2Section.raw.total}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => setActivePart('part2')}
              className="w-full py-3.5 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-bold uppercase tracking-[0.2em] hover:opacity-90 transition-opacity inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {part2Submitted ? <Eye size={15} /> : <Play size={14} />}
              <span>
                {part2Submitted
                  ? 'Review Part 2'
                  : part2Remaining < (exam.part2?.time_limit_seconds || 0)
                  ? 'Resume Part 2'
                  : 'Start Part 2'}
              </span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // VIEW B: Strict Single-Part Scrollable Exam / Review Sheet
  const isPart1 = activePart === 'part1';
  const partData = isPart1 ? exam.part1 : exam.part2;
  const questions = partData?.questions || [];
  const remainingSec = isPart1 ? part1Remaining : part2Remaining;
  const isSubmitted = isPart1 ? part1Submitted : part2Submitted;
  const answeredCount = questions.filter((q) => Boolean(answers[q.id])).length;
  const mondaiGroups = groupByMondai(questions);
  let runningQNumber = 0;

  return (
    <div className="max-w-4xl mx-auto px-4 pb-24 pt-6 relative z-10">
      {saveModal}

      {/* Fixed Top Control Bar (anchored below navbar across Part 1 & Part 2) */}
      <div className="fixed top-20 left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-4xl z-40 rounded-2xl border border-[var(--strong-border)] bg-[var(--background)]/92 backdrop-blur-md px-5 py-3.5 shadow-lg flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => setActivePart(null)}
          className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.15em] text-[var(--muted-text)] hover:text-[var(--foreground)] transition-colors cursor-pointer"
        >
          <ArrowLeft size={15} />
          <span>Back to Parts</span>
        </button>

        <div className="flex items-center gap-5">
          <div className="text-xs font-mono text-[var(--muted-text)]">
            <span className="text-[var(--foreground)] font-bold">{answeredCount}</span> / {questions.length} Answered
          </div>
          <div
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border font-mono text-sm font-semibold ${
              remainingSec <= 300 && !isSubmitted
                ? 'border-red-500/60 text-red-400 bg-red-500/10'
                : 'border-[var(--strong-border)] text-[var(--foreground)] bg-[var(--surface)]'
            }`}
          >
            <Clock size={14} />
            <span>{isSubmitted ? 'Review Mode' : formatTimer(remainingSec)}</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setSaveError('');
              setSaveSuccess('');
              setShowSaveModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[var(--strong-border)] hover:border-[var(--foreground)] text-xs font-semibold uppercase tracking-[0.15em] text-[var(--foreground)] transition-colors cursor-pointer"
          >
            <Bookmark size={13} />
            <span>{boundSlotIdx !== null ? `Saved (Slot ${boundSlotIdx + 1})` : 'Save'}</span>
          </button>

          {!isSubmitted ? (
            <button
              type="button"
              onClick={() => onSubmitPart(activePart)}
              className="px-5 py-2 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-bold uppercase tracking-[0.15em] hover:opacity-90 transition-opacity cursor-pointer"
            >
              Submit {isPart1 ? 'Part 1' : 'Part 2'}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.15em] text-green-400">
              <CheckCircle2 size={15} />
              Completed
            </span>
          )}
        </div>
      </div>
      <div className="h-24" />

      {/* Part Result Marks Banner (shown immediately on submit or review) */}
      {isSubmitted && (
        <div className="mb-8 rounded-2xl border border-[var(--strong-border)] bg-[var(--surface)]/70 p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Award size={22} className="text-[var(--theme-color,#F59E0B)]" />
            <div>
              <h2 className="text-lg font-semibold text-[var(--foreground)]">
                {isPart1 ? 'Part 1 Result' : 'Part 2 Result'}
              </h2>
              <p className="text-xs text-[var(--muted-text)]">
                Correct options are highlighted in green; incorrect selections are highlighted in red.
              </p>
            </div>
          </div>

          <div className="text-right">
            <div className="text-2xl font-bold font-mono text-[var(--foreground)]">
              {isPart1 ? `${p1Scaled} / ${p1MaxScaled}` : `${part2Section?.score || 0} / 60`}
            </div>
            <div className="text-xs text-[var(--muted-text)]">
              Raw: {isPart1 ? `${p1RawCorrect} / ${p1RawTotal}` : `${part2Section?.raw.correct || 0} / ${part2Section?.raw.total || 0}`}
            </div>
          </div>
        </div>
      )}

      {/* Part Title */}
      <div className="mb-10 text-center border-b border-[var(--strong-border)] pb-6">
        <h1 className="text-2xl md:text-3xl font-semibold text-[var(--foreground)] tracking-tight">
          {partData?.title}
        </h1>
      </div>

      {/* Continuous JLPT Listening Bar (Flexible: Play/Pause + Timebar) */}
      {activePart === 'part2' && (
        <ContinuousListeningBar
          questions={p2Questions}
          mode="flexible"
          timeLimitSeconds={exam?.part2?.time_limit_seconds || 3300}
          initialElapsedSec={Math.max(0, (exam?.part2?.time_limit_seconds || 3300) - part2Remaining)}
          isSubmitted={part2Submitted}
          onStart={() => setListeningActive(true)}
          onPauseChange={(paused) => setListeningPaused(paused)}
          onActiveQuestionChange={(qId) => setActiveQuestionId(qId)}
          onComplete={() => {
            if (!part2Submitted) onSubmitPart('part2');
          }}
        />
      )}

      {/* Scrollable Mondai Sections */}
      <div className="space-y-12">
        {mondaiGroups.map((group) => {
          const meta = JLPT_MONDAI_META[group.qType] || {
            jaTitle: '',
            instruction: '最もよいものを一つ選びなさい。',
            example: null,
          };
          let lastPassageId = null;

          return (
            <section
              key={`${activePart}-${group.mondaiNumber}-${group.qType}`}
              className="rounded-2xl border border-[var(--strong-border)] bg-[var(--surface)]/35 p-6 md:p-8 space-y-6"
            >
              <div className="border-b border-[var(--strong-border)] pb-5 space-y-2.5">
                <h2 className="text-lg md:text-xl font-bold text-[var(--foreground)] font-serif tracking-wide">
                  問題 {group.mondaiNumber}
                  {meta.jaTitle ? `　${meta.jaTitle}` : ''}
                </h2>
                <p className="text-sm md:text-base text-[var(--foreground)]/90 font-serif leading-relaxed">
                  {meta.instruction}
                </p>

                {meta.example && (
                  <div className="mt-4 rounded-xl border border-[var(--strong-border)] bg-[var(--background)]/75 p-4 md:p-5 space-y-3">
                    <div className="text-xs font-serif font-semibold text-[var(--muted-text)]">（例）</div>
                    <div className="text-base text-[var(--foreground)] font-serif">
                      {renderPaperText(meta.example.prompt)}
                    </div>
                    <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-[var(--muted-text)] font-serif">
                      {meta.example.options.map((exOpt, exIdx) => (
                        <span
                          key={exIdx}
                          className={
                            exIdx + 1 === meta.example.answerIndex
                              ? 'text-[var(--theme-color,#F59E0B)] font-semibold'
                              : ''
                          }
                        >
                          {exIdx + 1}　{exOpt}
                        </span>
                      ))}
                    </div>
                    <div className="text-xs text-[var(--muted-text)] font-serif">
                      正しい答えは <span className="font-bold text-[var(--theme-color,#F59E0B)]">{meta.example.answerIndex}</span> です。
                    </div>
                  </div>
                )}
              </div>

              <div className="divide-y divide-[var(--strong-border)]/60">
                {group.items.map((q) => {
                  runningQNumber += 1;
                  const qNum = runningQNumber;
                  const selected = answers[q.id] || null;
                  const showPassage = q.section === 'reading' && q.passage_id !== lastPassageId;
                  if (q.section === 'reading') {
                    lastPassageId = q.passage_id;
                  }
                  const longOptions = (q.options || []).some((o) => String(o).length > 18);

                  return (
                    <div key={q.id} className="py-6 first:pt-2 last:pb-2 space-y-4">
                      {showPassage && (
                        <div className="rounded-xl border border-[var(--strong-border)] bg-[var(--background)]/80 p-5 md:p-6 space-y-2 mb-5">
                          {q.title && (
                            <div className="text-xs font-serif font-semibold text-[var(--theme-color,#F59E0B)]">
                              【 {q.title} 】
                            </div>
                          )}
                          <div className="text-base leading-relaxed text-[var(--foreground)] whitespace-pre-line font-serif">
                            {q.passage}
                          </div>
                        </div>
                      )}

                      {activePart === 'part2' ? (
                        <div
                          className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                            activeQuestionId === q.id
                              ? 'bg-[var(--foreground)]/10 border border-[var(--foreground)]/30'
                              : ''
                          }`}
                        >
                          <span className="text-sm font-mono font-bold text-[var(--foreground)] shrink-0">
                            （{qNum}）
                          </span>
                          <span className="text-xs text-[var(--muted-text)] font-serif">
                            {activeQuestionId === q.id
                              ? 'Now playing — mark your answer'
                              : q.hide_options_until_reveal
                              ? 'Listen to the question and spoken options'
                              : 'Select the best answer from the choices below'}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-baseline gap-3 text-base md:text-lg leading-relaxed text-[var(--foreground)] font-serif">
                          <span className="text-sm font-mono font-bold text-[var(--muted-text)] shrink-0">
                            （{qNum}）
                          </span>
                          <span>{renderPaperText(q.question_text)}</span>
                        </div>
                      )}

                      <div
                        className={`pl-0 sm:pl-9 grid gap-2.5 ${
                          longOptions
                            ? 'grid-cols-1 md:grid-cols-2'
                            : (q.options || []).length === 3
                            ? 'grid-cols-1 sm:grid-cols-3'
                            : 'grid-cols-2 md:grid-cols-4'
                        }`}
                      >
                        {(q.options || []).map((opt, oIdx) => {
                          const isPicked = selected === opt;
                          const isCorrectOpt = opt === q.correct_answer;

                          let btnStyle =
                            'border-[var(--strong-border)]/80 text-[var(--foreground)] hover:border-[var(--foreground)]/60 bg-[var(--background)]/60';
                          if (!isSubmitted && isPicked) {
                            btnStyle =
                              'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)] font-semibold';
                          } else if (isSubmitted) {
                            if (isCorrectOpt) {
                              btnStyle = 'border-green-500 bg-green-500/15 text-green-400 font-semibold';
                            } else if (isPicked && !isCorrectOpt) {
                              btnStyle = 'border-red-500 bg-red-500/15 text-red-400 font-semibold';
                            } else {
                              btnStyle = 'border-[var(--strong-border)]/40 text-[var(--muted-text)] opacity-60';
                            }
                          }

                          return (
                            <button
                              key={oIdx}
                              type="button"
                              disabled={isSubmitted}
                              onClick={() => onSelectAnswer(q.id, opt)}
                              className={`px-3.5 py-2.5 rounded-lg border text-left text-sm font-serif transition-all flex items-center gap-2.5 ${
                                !isSubmitted ? 'cursor-pointer' : 'cursor-default'
                              } ${btnStyle}`}
                            >
                              <span className="font-mono text-xs opacity-65 shrink-0">{oIdx + 1}</span>
                              <span>
                                {activePart === 'part2' && q.hide_options_until_reveal && !isSubmitted
                                  ? `Option ${oIdx + 1}`
                                  : opt}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {isSubmitted && activePart === 'part2' && (q.dialogue || []).length > 0 && (
                        <div className="sm:ml-9 mt-3 p-4 rounded-xl border border-[var(--strong-border)]/60 bg-[var(--background)]/60 space-y-1.5 text-sm">
                          <div className="text-[11px] uppercase tracking-[0.18em] text-[var(--muted-text)] font-semibold">
                            Transcript
                          </div>
                          {(q.dialogue || []).map((turn, tIdx) => (
                            <div key={tIdx} className="text-[var(--foreground)]/90 leading-relaxed">
                              <span className="text-[11px] font-mono text-[var(--theme-color,#F59E0B)] mr-2">
                                [{turn.speaker}]
                              </span>
                              <span>{turn.text}</span>
                            </div>
                          ))}
                          {q.explanation && (
                            <p className="text-xs italic text-[var(--muted-text)] pt-1">{q.explanation}</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
