"use client";

import React from 'react';
import { Award } from 'lucide-react';
import { JLPT_MONDAI_META } from '../config/jlptPaperSections';
import { renderPaperText } from '../utils/mockExamFormatters';

export function MockExamScorecard({
  scorecard,
  title = 'Final JLPT Scorecard',
  subtitle,
  className = '',
}) {
  if (!scorecard) return null;

  return (
    <div className={`rounded-2xl border border-[var(--strong-border)] bg-[var(--surface)]/70 p-4 sm:p-6 md:p-8 space-y-5 sm:space-y-6 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-[var(--strong-border)] pb-4">
        <div className="flex items-center gap-3 min-w-0">
          <Award size={22} className="text-[var(--theme-color,#F59E0B)] shrink-0" />
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-semibold text-[var(--foreground)]">{title}</h3>
            <p className="text-xs text-[var(--muted-text)]">
              {subtitle || `Pass mark: ${scorecard.passTotal} / 180 + sectional minimums`}
            </p>
          </div>
        </div>
        <div className="text-left sm:text-right">
          <div className="text-2xl sm:text-3xl font-bold font-mono text-[var(--foreground)]">
            {scorecard.totalScore} <span className="text-sm sm:text-base font-normal text-[var(--muted-text)]">/ 180</span>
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
  );
}

export function MockExamPaperSections({
  mondaiGroups,
  activePart,
  answers,
  isSubmitted,
  activeQuestionId,
  onSelectAnswer,
}) {
  return (
    <div className="space-y-6 sm:space-y-12">
      {mondaiGroups.map((group) => {
        const meta = JLPT_MONDAI_META[group.qType] || {
          jaTitle: '',
          instruction: '最もよいものを一つ選びなさい。',
          example: null,
        };

        return (
          <section
            key={`${activePart}-${group.mondaiNumber}-${group.qType}`}
            className="rounded-2xl border border-[var(--strong-border)] bg-[var(--card-bg)] p-4 sm:p-6 md:p-8 space-y-4 sm:space-y-6 overflow-hidden"
          >
            <div className="border-b border-[var(--strong-border)] pb-4 sm:pb-5 space-y-2 sm:space-y-2.5">
              <h2 className="text-xl sm:text-2xl md:text-3xl font-bold text-[var(--foreground)] font-serif tracking-wide">
                問題 {group.mondaiNumber}
                {meta.jaTitle ? `　${meta.jaTitle}` : ''}
              </h2>
              <p className="text-sm sm:text-lg md:text-xl text-[var(--foreground)]/90 font-serif leading-relaxed">
                {meta.instruction}
              </p>

              {meta.example && (
                <div className="mt-3 sm:mt-4 rounded-xl border border-[var(--strong-border)] bg-[var(--background)]/75 p-3.5 sm:p-4 md:p-5 space-y-2.5 sm:space-y-3">
                  <div className="text-sm sm:text-base font-serif font-semibold text-[var(--muted-text)]">（例）</div>
                  <div className="text-base sm:text-xl text-[var(--foreground)] font-serif leading-relaxed">
                    {renderPaperText(meta.example.prompt)}
                  </div>
                  <div className="flex flex-wrap gap-x-4 sm:gap-x-6 gap-y-1.5 sm:gap-y-2 text-sm sm:text-lg text-[var(--muted-text)] font-serif">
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
                  <div className="text-sm sm:text-base text-[var(--muted-text)] font-serif">
                    正しい答えは <span className="font-bold text-[var(--theme-color,#F59E0B)]">{meta.example.answerIndex}</span> です。
                  </div>
                </div>
              )}
            </div>

            <div className="divide-y divide-[var(--strong-border)]/60">
              {group.items.map(({ q, qNum, showPassage }) => {
                const selected = answers[q.id] || null;
                const longOptions = (q.options || []).some((o) => String(o).length > 18);

                return (
                  <div key={q.id} className="py-4 sm:py-6 first:pt-2 last:pb-2 space-y-3 sm:space-y-4">
                    {showPassage && (
                      <div className="rounded-xl border border-[var(--strong-border)] bg-[var(--background)]/80 p-3.5 sm:p-5 md:p-6 space-y-2 mb-3 sm:mb-5">
                        {q.title && (
                          <div className="text-sm sm:text-base font-serif font-semibold text-[var(--theme-color,#F59E0B)]">
                            【 {q.title} 】
                          </div>
                        )}
                        <div className="text-base sm:text-xl leading-relaxed text-[var(--foreground)] whitespace-pre-line font-serif break-words">
                          {q.passage}
                        </div>
                      </div>
                    )}

                    {activePart === 'part2' ? (
                      <div
                        className={`flex items-center gap-2.5 sm:gap-3 px-2.5 sm:px-3 py-2 rounded-lg transition-colors ${
                          activeQuestionId === q.id
                            ? 'bg-[var(--foreground)]/10 border border-[var(--foreground)]/30'
                            : ''
                        }`}
                      >
                        <span className="text-base sm:text-lg font-mono font-bold text-[var(--foreground)] shrink-0">
                          （{qNum}）
                        </span>
                        <span className="text-sm sm:text-base text-[var(--muted-text)] font-serif">
                          {activeQuestionId === q.id
                            ? 'Now playing — mark your answer'
                            : q.hide_options_until_reveal
                            ? 'Listen to the question and spoken options'
                            : 'Select the best answer from the choices below'}
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-baseline gap-2 sm:gap-3 text-base sm:text-xl md:text-2xl font-medium leading-relaxed text-[var(--foreground)] font-serif min-w-0">
                        <span className="text-sm sm:text-lg font-mono font-bold text-[var(--foreground)] shrink-0">
                          （{qNum}）
                        </span>
                        <span className="min-w-0 break-words">{renderPaperText(q.question_text)}</span>
                      </div>
                    )}

                    <div
                      className={`pl-0 sm:pl-9 grid gap-2 sm:gap-2.5 ${
                        longOptions
                          ? 'grid-cols-1 md:grid-cols-2'
                          : (q.options || []).length === 3
                          ? 'grid-cols-1 sm:grid-cols-3'
                          : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-4'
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
                            btnStyle = 'border-green-500 bg-green-500 text-sakura-dark dark:text-black font-semibold';
                          } else if (isPicked && !isCorrectOpt) {
                            btnStyle = 'border-red-500 bg-red-500 text-sakura-dark dark:text-black font-semibold';
                          } else {
                            btnStyle = 'border-[var(--strong-border)] text-[var(--foreground)] font-medium';
                          }
                        }

                        return (
                          <button
                            key={oIdx}
                            type="button"
                            disabled={isSubmitted}
                            onClick={() => onSelectAnswer(q.id, opt)}
                            className={`w-full min-w-0 px-3.5 py-2.5 rounded-lg border text-left text-base sm:text-lg font-serif transition-all flex items-start sm:items-center gap-2.5 break-words ${
                              !isSubmitted ? 'cursor-pointer' : 'cursor-default'
                            } ${btnStyle}`}
                          >
                            <span className="font-mono text-sm sm:text-base opacity-80 shrink-0 leading-snug">{oIdx + 1}</span>
                            <span className="min-w-0 break-words leading-snug">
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
  );
}
