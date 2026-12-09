"use client";

import React from 'react';
import { toRomaji } from 'wanakana';
import { getDisplayMeaning, getDisplayReading, renderVocabText } from '../utils/flashcardHelpers';

export default function FlashcardRevealSection({
  currentCard,
  displayCategory,
  status,
  effectiveShowFurigana,
  showRomaji = false,
  currentCardSenses,
  displayExample,
  safeRenderWithUnderline,
  setShowSensesModal,
  tLocal,
}) {
  if (status === 'idle') return null;

  if (displayCategory === 'listening') {
    return (
      <div className="w-full max-w-lg text-left rounded-2xl border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] p-5 space-y-3 mt-8 animate-fade-in">
        <div className="text-[11px] uppercase tracking-[0.2em] text-[var(--muted-text)] font-semibold">
          {tLocal('Transcript')}
        </div>
        <div className="space-y-2">
          {(currentCard.dialogue || []).map((turn, idx) => (
            <div key={idx} className="text-sm leading-relaxed text-[var(--foreground)]">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--theme-color,#F59E0B)] mr-2">
                [{turn.speaker}]
              </span>
              <span>{turn.text}</span>
            </div>
          ))}
        </div>
        {currentCard.explanation && (
          <div className="pt-3 border-t border-[var(--strong-border)]/60 text-xs text-[var(--muted-text)] italic leading-relaxed">
            {currentCard.explanation}
          </div>
        )}
      </div>
    );
  }

  if (
    displayCategory === 'vocabulary' ||
    displayCategory === 'grammar' ||
    displayCategory === 'comprehension'
  ) {
    return null;
  }

  return (
    <div className="flex flex-col items-center w-full max-w-lg mt-4 sm:mt-8 animate-fade-in px-2 sm:px-0">
      <div className="flex flex-wrap justify-center gap-6 sm:gap-16 mb-3 sm:mb-6">
        <div className="flex flex-col items-center">
          <span className="text-xs sm:text-base uppercase tracking-[0.2em] text-[var(--muted-text)] mb-1 sm:mb-2">
            {tLocal('Reading')}
          </span>
          <span className="text-lg sm:text-xl font-light text-[var(--foreground)]">
            {getDisplayReading(currentCard)}
          </span>
          {showRomaji && getDisplayReading(currentCard) && (
            <span className="text-xs font-mono uppercase tracking-wider text-[var(--muted-text)] mt-0.5 sm:mt-1">
              {toRomaji(getDisplayReading(currentCard))}
            </span>
          )}
        </div>
        <div className="flex flex-col items-center">
          <span className="text-xs sm:text-base uppercase tracking-[0.2em] text-[var(--muted-text)] mb-1 sm:mb-2">
            {tLocal('Meaning')}
          </span>
          <span className="text-lg sm:text-xl font-light text-[var(--foreground)]">
            {getDisplayMeaning(currentCard)}
          </span>
        </div>
      </div>

      {currentCardSenses.length > 0 && (
        <div className="flex justify-center mb-3 sm:mb-6 animate-fade-in">
          <button
            type="button"
            onClick={() => setShowSensesModal(true)}
            className="px-4 py-2 rounded-full border border-[var(--strong-border)] dark:border-white/20 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-xs sm:text-sm font-semibold uppercase tracking-[0.15em] transition-all flex items-center gap-1.5 cursor-pointer"
            title={tLocal('Press E to view nuances')}
          >
            <span>{tLocal('View Nuances & Senses')}</span>
            <span className="hidden sm:inline font-mono text-sm opacity-80">[E]</span>
          </button>
        </div>
      )}

      {displayExample && (
        <div className="flex flex-col items-center max-w-md text-center mb-2 sm:mb-4">
          <span className="text-base sm:text-xl text-sakura-dark dark:text-white opacity-90 mb-1 sm:mb-2 leading-relaxed">
            {renderVocabText(displayExample.ja, effectiveShowFurigana)}
          </span>
          {showRomaji && displayExample.ro && (
            <span className="text-sm sm:text-lg italic text-[var(--muted-text)] mb-1">
              {safeRenderWithUnderline(displayExample.ro)}
            </span>
          )}
          <span className="text-sm sm:text-lg text-[var(--muted-text)]">
            {safeRenderWithUnderline(displayExample.en)}
          </span>
        </div>
      )}
    </div>
  );
}
