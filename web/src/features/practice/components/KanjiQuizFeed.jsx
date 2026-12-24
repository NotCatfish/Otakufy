"use client";

import React, { useEffect, useRef } from 'react';
import { toRomaji } from 'wanakana';
import { Volume2, ChevronRight } from 'lucide-react';
import { FuriganaText } from './FuriganaText';
import FlashcardPrompt from './FlashcardPrompt';
import { getDisplayMeaning, getDisplayReading, renderVocabText } from '../utils/flashcardHelpers';

const STATUS_STYLE = {
  correct: {
    stripeColor: '#16a34a',
    badge: 'bg-emerald-600 text-white border-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-400/40',
    label: 'Correct',
  },
  partial: {
    stripeColor: '#d97706',
    badge: 'bg-amber-600 text-white border-amber-700 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-400/40',
    label: 'Partial',
  },
  incorrect: {
    stripeColor: '#e11d48',
    badge: 'bg-rose-600 text-white border-rose-700 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-400/40',
    label: 'Incorrect',
  },
};

export default function KanjiQuizFeed({
  category = 'kanji',
  history = [],
  currentCard,
  levelLabel,
  status,
  skipEnglish,
  showRomaji,
  effectiveShowFurigana,
  resolveAudioUrl,
  onSelectHistoryCard,
  onPlayCardAudio,
  tLocal,
  children,
}) {
  const bottomAnchorRef = useRef(null);
  const isKana = category === 'kana';

  useEffect(() => {
    bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [history.length, currentCard?.id]);

  const activeLabel = levelLabel || currentCard?.jlpt_level || (isKana ? 'Kana' : 'N5');
  const quizTitle = isKana ? `${activeLabel} Reading Quiz` : `JLPT ${activeLabel} Reading Quiz`;

  return (
    <div className="w-full min-w-0 flex flex-col gap-3 sm:gap-3.5 pb-4">
      {/* Completed compact result cards (Kotoba Discord-style vertical feed) */}
      {history.length > 0 && (
        <div className="w-full flex flex-col gap-2.5 sm:gap-3">
          {history.map((entry) => {
            const st = STATUS_STYLE[entry.status] || STATUS_STYLE.incorrect;
            const reading = getDisplayReading(entry.card);
            const meaning = getDisplayMeaning(entry.card);
            const cardLevel = entry.card?.jlpt_level || levelLabel || (isKana ? 'Kana' : 'N5');
            const entryTitle = isKana ? `${cardLevel} Reading Quiz` : `JLPT ${cardLevel} Reading Quiz`;
            const entryPrompt = entry.card?.kanji || entry.card?.text || '';
            const cardExample = entry.example;

            return (
              <div
                key={entry.uid}
                role="button"
                tabIndex={0}
                onClick={() => onSelectHistoryCard(entry)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectHistoryCard(entry);
                  }
                }}
                aria-label={`View details for ${entryPrompt}`}
                style={{ borderLeftColor: st.stripeColor }}
                className="group w-full text-left rounded-xl border-t border-r border-b border-l-4 border-t-[var(--strong-border)] border-r-[var(--strong-border)] border-b-[var(--strong-border)] dark:border-t-white/10 dark:border-r-white/10 dark:border-b-white/10 bg-[var(--card-bg)] dark:bg-[#1e1f22] hover:bg-[var(--surface)] dark:hover:bg-[#26282c] px-3 py-3 sm:px-5 sm:py-3.5 transition-all cursor-pointer shadow-sm"
              >
                {/* Top metadata row */}
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-[12px] sm:text-[13px] font-bold text-[var(--heading-color)] dark:text-sky-400 tracking-wide">
                      {entryTitle}
                    </span>
                    <span className={`text-[10px] font-bold uppercase tracking-[0.14em] px-2.5 py-0.5 rounded-full border ${st.badge}`}>
                      {tLocal(st.label)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayCardAudio(entry.card);
                      }}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--muted-text)] hover:text-[var(--foreground)] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                      title={tLocal('Play Audio (Spacebar)')}
                      aria-label={`Play audio for ${entry.card?.kanji || ''}`}
                    >
                      <Volume2 size={14} />
                    </button>
                    <span className="hidden sm:inline-flex items-center gap-0.5 text-[10px] uppercase tracking-[0.12em] text-[var(--muted-text)] group-hover:text-[var(--foreground)] dark:group-hover:text-white transition-colors">
                      {tLocal('Details')}
                      <ChevronRight size={12} />
                    </span>
                  </div>
                </div>

                {/* User's submitted line */}
                <div className="text-xs sm:text-[13px] text-[var(--muted-text)] mb-2.5">
                  <span className="opacity-75">{tLocal('You:')} </span>
                  {entry.wasSkipped || (!entry.userReading && !entry.userMeaning) ? (
                    <span className="italic opacity-80">{tLocal('Skipped')}</span>
                  ) : (
                    <span className="font-medium text-[var(--foreground)] dark:text-white/90">
                      {entry.userReading || '—'}
                      {entry.userMeaning ? ` · ${entry.userMeaning}` : ''}
                    </span>
                  )}
                </div>

                {/* Compact reading / meaning grid (matches Kotoba card layout) */}
                <div className={`grid grid-cols-1 gap-2 sm:gap-5 items-start ${isKana ? 'sm:grid-cols-[auto_1fr]' : 'sm:grid-cols-[auto_1fr_1.4fr]'}`}>
                  <div className="flex flex-col">
                    <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-text)] font-semibold mb-0.5">
                      {isKana ? 'Kana' : 'Kanji'}
                    </span>
                    <span className="text-xl sm:text-2xl font-serif font-normal text-[var(--foreground)] dark:text-white leading-tight">
                      <FuriganaText text={entryPrompt} showFurigana={false} />
                    </span>
                  </div>

                  <div className="flex flex-col min-w-0">
                    <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-text)] font-semibold mb-0.5">
                      {tLocal('Reading')}
                    </span>
                    <span className="text-sm sm:text-[15px] font-medium text-[var(--foreground)] dark:text-white/95 break-words">
                      {reading || '—'}
                    </span>
                    {(showRomaji || isKana) && reading && (
                      <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--muted-text)] mt-0.5">
                        {toRomaji(reading)}
                      </span>
                    )}
                  </div>

                  {!isKana && (
                    <div className="flex flex-col min-w-0">
                      <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-text)] font-semibold mb-0.5">
                        {tLocal('Meaning')}
                      </span>
                      <span className="text-sm sm:text-[15px] font-normal text-[var(--foreground)]/90 dark:text-white/85 break-words">
                        {meaning || '—'}
                      </span>
                    </div>
                  )}
                </div>

                {cardExample?.ja && (
                  <div className="mt-2 pt-2 border-t border-[var(--strong-border)]/40 dark:border-white/10 text-xs text-[var(--muted-text)] flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-[var(--foreground)]/85 dark:text-white/80 font-serif">
                      {renderVocabText(cardExample.ja, effectiveShowFurigana)}
                    </span>
                    {cardExample.en && (
                      <span className="italic opacity-80 truncate max-w-full">
                        {String(cardExample.en).replace(/[{}]/g, '')}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Active Kotoba-style question prompt box + input form */}
      <div
        style={{ borderLeftColor: 'var(--heading-color)' }}
        className="w-full rounded-xl border-t border-r border-b border-l-4 border-t-[var(--strong-border)] border-r-[var(--strong-border)] border-b-[var(--strong-border)] dark:border-t-white/15 dark:border-r-white/15 dark:border-b-white/15 bg-[var(--card-bg)] dark:bg-[#1e1f22] px-4 py-4 sm:px-6 sm:py-5 shadow-md flex flex-col items-center"
      >
        <div className="w-full text-left mb-3">
          <div className="text-[13px] sm:text-sm font-bold text-[var(--heading-color)] dark:text-white tracking-wide">
            {quizTitle}
          </div>
          <div className="text-xs sm:text-[13px] text-[var(--muted-text)] mt-0.5">
            {skipEnglish ? tLocal('Type the reading!') : tLocal('Type the reading & meaning!')}
          </div>
        </div>

        {/* Theme-matched kanji prompt card (follows seasonal Light & Dark theme tokens) */}
        <div className="w-full max-w-md rounded-lg border border-[var(--strong-border)] dark:border-white/15 bg-[var(--background)] dark:bg-[#111214] px-3 sm:px-4 py-6 sm:py-8 flex items-center justify-center text-center shadow-inner mb-4 sm:mb-5 min-h-[116px] sm:min-h-[140px] overflow-hidden">
          <div className="[&_span]:!text-[var(--foreground)] dark:[&_span]:!text-white font-serif">
            <FlashcardPrompt
              currentCard={currentCard}
              displayCategory={isKana ? 'kana' : 'kanji'}
              status={status}
              effectiveShowFurigana={false}
              resolveAudioUrl={resolveAudioUrl}
              tLocal={tLocal}
            />
          </div>
        </div>

        {children}
      </div>

      <div ref={bottomAnchorRef} className="h-1" />
    </div>
  );
}
