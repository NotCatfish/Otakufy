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
      <div className="w-full max-w-lg text-left rounded-2xl border border-[var(--strong-border)] bg-[var(--surface)]/60 p-5 space-y-3 mt-8 animate-fade-in">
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
    <div className="flex flex-col items-center w-full max-w-lg mt-8 animate-fade-in">
      <div className="flex gap-16 mb-6">
        <div className="flex flex-col items-center">
          <span className="text-base uppercase tracking-[0.2em] text-[var(--muted-text)] mb-2">
            {tLocal('Reading')}
          </span>
          <span className="text-xl font-light text-[var(--foreground)]">
            {getDisplayReading(currentCard)}
          </span>
          {showRomaji && getDisplayReading(currentCard) && (
            <span className="text-xs font-mono uppercase tracking-wider text-[var(--muted-text)] mt-1">
              {toRomaji(getDisplayReading(currentCard))}
            </span>
          )}
        </div>
        <div className="flex flex-col items-center">
          <span className="text-base uppercase tracking-[0.2em] text-[var(--muted-text)] mb-2">
            {tLocal('Meaning')}
          </span>
          <span className="text-xl font-light text-[var(--foreground)]">
            {getDisplayMeaning(currentCard)}
          </span>
        </div>
      </div>

      {currentCardSenses.length > 0 && (
        <div className="flex justify-center mb-6 animate-fade-in">
          <button
            type="button"
            onClick={() => setShowSensesModal(true)}
            className="text-base font-medium text-[var(--muted-text)] hover:text-[var(--foreground)] transition-colors duration-200 flex items-center gap-1.5 cursor-pointer tracking-wide"
            title={tLocal('Press E to view nuances')}
          >
            <span>{tLocal('View Nuances & Senses')}</span>
            <span className="font-mono text-sm opacity-80">[E]</span>
          </button>
        </div>
      )}

      {displayExample && (
        <div className="flex flex-col items-center max-w-md text-center mb-4">
          <span className="text-xl text-sakura-dark dark:text-white opacity-90 mb-2">
            {renderVocabText(displayExample.ja, effectiveShowFurigana)}
          </span>
          {showRomaji && displayExample.ro && (
            <span className="text-lg italic text-[var(--muted-text)] mb-1">
              {safeRenderWithUnderline(displayExample.ro)}
            </span>
          )}
          <span className="text-lg text-[var(--muted-text)]">
            {safeRenderWithUnderline(displayExample.en)}
          </span>
        </div>
      )}
    </div>
  );
}
