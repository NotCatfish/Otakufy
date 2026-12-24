"use client";

import React from 'react';
import { FuriganaText } from './FuriganaText';

export default function FlashcardChoicePanel({
  currentCard,
  displayCategory,
  displayOptions,
  status,
  readingInput,
  selectedOption,
  setSelectedOption,
  effectiveShowFurigana,
  handleVocabAnswer,
  handleSkip,
  handleNext,
  currentIndex,
  queueLength,
  setShowSaveModal,
  setValidationError,
  navigateBack,
  tLocal,
}) {
  return (
    <div className="w-full max-w-3xl flex flex-col gap-3 sm:gap-4 min-w-0">
      <div
        className={`grid grid-cols-1 ${
          displayOptions.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
        } gap-2.5 sm:gap-4 mb-2.5 sm:mb-4 w-full min-w-0`}
      >
        {displayOptions.map((opt, i) => {
          const cleanOpt = typeof opt === 'string' ? opt.replace(/[{}]/g, '') : String(opt || '');
          const cleanAnswer =
            typeof currentCard.answer === 'string'
              ? currentCard.answer.replace(/[{}]/g, '')
              : String(currentCard.answer || '');
          const optLen = cleanOpt.length;

          const textSizeClass =
            optLen > 30
              ? 'text-sm sm:text-lg md:text-xl px-3.5 py-2.5 sm:px-6 sm:py-5'
              : optLen > 15
              ? 'text-[15px] sm:text-xl md:text-2xl px-3.5 py-2.5 sm:px-6 sm:py-4'
              : optLen > 8
              ? 'text-base sm:text-2xl md:text-3xl px-3.5 py-3 sm:px-7 sm:py-4'
              : 'text-lg sm:text-2xl md:text-3xl px-4 py-3 sm:px-7 sm:py-4';

          const leadingClass =
            effectiveShowFurigana && optLen > 15 ? 'leading-[1.9] sm:leading-[2.4]' : 'leading-snug sm:leading-normal';

          let btnClass = `min-h-[44px] sm:min-h-[52px] border rounded-xl transition-all duration-300 text-center relative flex items-center justify-center w-full min-w-0 max-w-full overflow-hidden break-words ${textSizeClass} ${leadingClass} `;

          if (status === 'idle') {
            btnClass +=
              selectedOption === opt
                ? ' border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)] dark:border-white dark:bg-[#333336] dark:text-white font-medium scale-[1.02]'
                : ' bg-[var(--card-bg)] dark:bg-[#262626] border-sakura/40 dark:border-white/15 text-[var(--foreground)] dark:text-white font-medium dark:font-light hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)]';
          } else if (cleanOpt === cleanAnswer) {
            btnClass += ' border-green-500 bg-green-500 text-sakura-dark dark:text-black font-semibold';
          } else if (opt === readingInput && cleanOpt !== cleanAnswer) {
            btnClass += ' border-red-500 bg-red-500 text-sakura-dark dark:text-black font-semibold';
          } else {
            btnClass += ' bg-[var(--surface)]/50 dark:bg-[#262626]/60 border-sakura/20 dark:border-white/10 text-sakura/40 dark:text-white/30';
          }

          return (
            <button
              key={i}
              disabled={status !== 'idle'}
              onClick={() =>
                displayCategory === 'listening' ? setSelectedOption(opt) : handleVocabAnswer(opt)
              }
              className={btnClass}
            >
              <span className="hidden sm:inline absolute top-2 left-2.5 text-[10px] opacity-35 pointer-events-none select-none">[{i + 1}]</span>
              {displayCategory === 'listening' &&
              currentCard.hide_options_until_reveal &&
              status === 'idle' ? (
                <span className="tracking-widest uppercase text-xs opacity-70">
                  {tLocal('Option')} {i + 1}
                </span>
              ) : (
                <FuriganaText
                  text={cleanOpt}
                  showFurigana={
                    effectiveShowFurigana &&
                    (status !== 'idle' || currentCard.type !== 'kanji_writing')
                  }
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-3 w-full max-w-sm mx-auto">
        {status === 'idle' ? (
          <p className="hidden sm:block text-center text-[10px] uppercase tracking-widest text-sakura-dark dark:text-white/50 font-medium mb-2">
            <kbd className="px-1.5 py-0.5 border border-sakura/40 dark:border-white/20 rounded mx-1 bg-sakura/10 dark:bg-transparent font-mono font-bold text-sakura dark:text-white">
              1-{displayOptions.length || 4}
            </kbd>{' '}
            {tLocal('Select')} &nbsp;•&nbsp;
            {displayCategory === 'listening' && (
              <>
                <kbd className="px-1.5 py-0.5 border border-sakura/40 dark:border-white/20 rounded mx-1 bg-sakura/10 dark:bg-transparent font-mono font-bold text-sakura dark:text-white">
                  Enter
                </kbd>{' '}
                {tLocal('Submit')} &nbsp;•&nbsp;
              </>
            )}
            <kbd className="px-1.5 py-0.5 border border-sakura/40 dark:border-white/20 rounded mx-1 bg-sakura/10 dark:bg-transparent font-mono font-bold text-sakura dark:text-white">
              →
            </kbd>{' '}
            {tLocal('Skip')}
          </p>
        ) : (
          <p className="hidden sm:block text-center text-[10px] uppercase tracking-widest text-sakura-dark dark:text-white/50 font-medium mb-2">
            <kbd className="px-1.5 py-0.5 border border-sakura/40 dark:border-white/20 rounded mx-1 bg-sakura/10 dark:bg-transparent font-mono font-bold text-sakura dark:text-white">
              Enter
            </kbd>{' '}
            {tLocal('Next')}
          </p>
        )}

        {status === 'idle' ? (
          <div className="flex flex-col gap-3 w-full">
            {displayCategory === 'listening' && (
              <button
                type="button"
                disabled={selectedOption === null}
                onClick={() => selectedOption !== null && handleVocabAnswer(selectedOption)}
                className={`w-full min-h-[48px] py-3.5 rounded-full text-xs uppercase tracking-[0.2em] transition-all font-bold flex items-center justify-center border ${
                  selectedOption !== null
                    ? 'border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] shadow-sm dark:shadow-none cursor-pointer'
                    : 'border-sakura/20 dark:border-white/10 text-sakura/40 dark:text-white/25 cursor-not-allowed'
                }`}
              >
                {tLocal('Submit')}
              </button>
            )}
            <div className="flex gap-2 sm:gap-4 w-full min-w-0">
              <button
                type="button"
                onClick={() => handleSkip()}
                className="flex-1 min-w-0 min-h-[44px] py-3 px-2 bg-[var(--card-bg)] dark:bg-transparent border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.12em] sm:tracking-[0.2em] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-white dark:hover:text-black transition-all text-[var(--foreground)] dark:text-white/60 font-medium flex items-center justify-center"
              >
                {tLocal('Skip')}
              </button>
              <button
                type="button"
                onClick={() => setShowSaveModal(true)}
                className="flex-1 min-w-0 min-h-[44px] py-3 px-2 bg-[var(--card-bg)] dark:bg-transparent border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.12em] sm:tracking-[0.2em] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-white dark:hover:text-black transition-all text-[var(--foreground)] dark:text-white/60 font-medium flex items-center justify-center"
              >
                {tLocal('Save')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setValidationError('');
                  navigateBack();
                }}
                className="flex-1 min-w-0 min-h-[44px] py-3 px-2 bg-[var(--card-bg)] dark:bg-transparent border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.12em] sm:tracking-[0.2em] hover:bg-red-500 hover:!text-white hover:border-red-500 transition-all text-[var(--foreground)] dark:text-white/60 font-medium flex items-center justify-center"
              >
                {tLocal('Quit')}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 w-full animate-fade-in">
            <button
              type="button"
              onClick={handleNext}
              className="w-full min-h-[48px] py-4 border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white rounded-full text-xs uppercase tracking-[0.2em] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] transition-all font-bold flex items-center justify-center shadow-sm dark:shadow-none"
            >
              {currentIndex + 1 >= queueLength ? tLocal('Finish') : tLocal('Next')}
            </button>
            <div className="flex gap-2.5 sm:gap-4 w-full min-w-0">
              <button
                type="button"
                onClick={() => {
                  setValidationError('');
                  navigateBack();
                }}
                className="flex-1 min-w-0 min-h-[44px] py-3 px-2 bg-[var(--card-bg)] dark:bg-transparent border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.14em] sm:tracking-[0.2em] hover:bg-red-500 hover:!text-white hover:border-red-500 transition-all text-[var(--foreground)] dark:text-white/60 font-medium flex items-center justify-center"
              >
                {tLocal('Quit')}
              </button>
              <button
                type="button"
                onClick={() => setShowSaveModal(true)}
                className="flex-1 min-w-0 min-h-[44px] py-3 px-2 bg-[var(--card-bg)] dark:bg-transparent border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.14em] sm:tracking-[0.2em] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-white dark:hover:text-black transition-all text-[var(--foreground)] dark:text-white/60 font-medium flex items-center justify-center"
              >
                {tLocal('Save')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
