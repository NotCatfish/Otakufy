"use client";

import React, { useEffect, useState } from 'react';
import { Clock, Award, Coffee, Play, Eye, XCircle } from 'lucide-react';
import ContinuousListeningBar from './ContinuousListeningBar';
import { computeMockScorecard, formatTimer } from '../utils/mockScoring';
import { JLPT_MONDAI_META } from '../config/jlptPaperSections';
import { renderPaperText, groupByMondai } from '../utils/mockExamFormatters';

export default function StrictMockExam({
  strictSession,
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
          className="px-7 py-3.5 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-bold uppercase tracking-[0.2em] hover:opacity-90 transition-opacity inline-flex items-center gap-2 cursor-pointer"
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

  const scorecard = isFinished ? computeMockScorecard(exam, answers) : null;
  const mondaiGroups = groupByMondai(questions);
  let runningQNumber = 0;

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
                className="px-5 py-2 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-bold uppercase tracking-[0.15em] hover:opacity-90 transition-opacity cursor-pointer"
              >
                {stage === 'part1' ? 'Submit Part 1' : 'Submit Exam'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onAbandon}
              className="px-5 py-2 rounded-full bg-[var(--foreground)] text-[var(--background)] text-xs font-bold uppercase tracking-[0.15em] hover:opacity-90 transition-opacity cursor-pointer"
            >
              Finish & Exit
            </button>
          )}
        </div>
      </div>
      <div className="h-24" />

      {/* Final Scorecard + Part 1 / Part 2 Review Tabs */}
      {isFinished && scorecard && (
        <div className="space-y-6 mb-10">
          <div className="rounded-2xl border border-[var(--strong-border)] bg-[var(--surface)]/70 p-6 md:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--strong-border)] pb-4">
              <div className="flex items-center gap-3">
                <Award size={22} className="text-[var(--theme-color,#F59E0B)]" />
                <div>
                  <h2 className="text-lg font-semibold text-[var(--foreground)]">
                    Final Strict Exam Scorecard ({exam.level})
                  </h2>
                  <p className="text-xs text-[var(--muted-text)]">
                    Pass requirement: {scorecard.passTotal} / 180 total and sectional minimums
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
              key={`${activeViewPart}-${group.mondaiNumber}-${group.qType}`}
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

                      {activeViewPart === 'part2' ? (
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
                          if (!isFinished && isPicked) {
                            btnStyle =
                              'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)] font-semibold';
                          } else if (isFinished) {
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
                              disabled={isFinished}
                              onClick={() => onSelectAnswer(q.id, opt)}
                              className={`px-3.5 py-2.5 rounded-lg border text-left text-sm font-serif transition-all flex items-center gap-2.5 ${
                                !isFinished ? 'cursor-pointer' : 'cursor-default'
                              } ${btnStyle}`}
                            >
                              <span className="font-mono text-xs opacity-65 shrink-0">{oIdx + 1}</span>
                              <span>
                                {activeViewPart === 'part2' && q.hide_options_until_reveal && !isFinished
                                  ? `Option ${oIdx + 1}`
                                  : opt}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {isFinished && activeViewPart === 'part2' && (q.dialogue || []).length > 0 && (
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
