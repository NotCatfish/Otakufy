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
    <div className="w-full max-w-3xl flex flex-col gap-4">
      <div
        className={`grid grid-cols-1 ${
          displayOptions.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
        } gap-4 mb-4`}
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
              ? 'text-base sm:text-lg md:text-xl px-4 py-5'
              : optLen > 15
              ? 'text-lg sm:text-xl md:text-2xl px-5 py-4'
              : optLen > 8
              ? 'text-xl sm:text-2xl md:text-3xl px-6 py-4'
              : 'text-2xl md:text-3xl px-6 py-4';

          const leadingClass =
            effectiveShowFurigana && optLen > 15 ? 'leading-[2.5]' : 'leading-normal';

          let btnClass = `min-h-[52px] border rounded-xl transition-all duration-300 text-center relative flex items-center justify-center w-full ${textSizeClass} ${leadingClass} `;

          if (status === 'idle') {
            btnClass +=
              selectedOption === opt
                ? ' border-sakura dark:border-white bg-sakura/15 dark:bg-white/10 text-sakura-dark dark:text-white font-medium dark:font-light scale-[1.02]'
                : ' border-sakura/40 dark:border-white/20 text-sakura-dark dark:text-white font-medium dark:font-light hover:border-sakura dark:hover:border-white/60 hover:bg-sakura/10 dark:hover:bg-white/5';
          } else if (cleanOpt === cleanAnswer) {
            btnClass += ' border-green-500 bg-green-500/10 text-green-400';
          } else if (opt === readingInput && cleanOpt !== cleanAnswer) {
            btnClass += ' border-red-500 bg-red-500/10 text-red-400';
          } else {
            btnClass += ' border-sakura/20 dark:border-white/5 text-sakura/40 dark:text-white/20';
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
              <span className="absolute top-2 left-3 text-[10px] opacity-30">[{i + 1}]</span>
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
          <p className="text-center text-[10px] uppercase tracking-widest text-sakura-dark dark:text-white/50 font-medium mb-2">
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
          <p className="text-center text-[10px] uppercase tracking-widest text-sakura-dark dark:text-white/50 font-medium mb-2">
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
                className={`w-full min-h-[48px] py-3.5 rounded-full text-xs uppercase tracking-[0.2em] transition-all font-bold flex items-center justify-center ${
                  selectedOption !== null
                    ? 'bg-sakura dark:bg-white text-white dark:text-black hover:bg-sakura-dark dark:hover:bg-white/90 shadow-md dark:shadow-none cursor-pointer'
                    : 'border border-sakura/20 dark:border-white/10 text-sakura/40 dark:text-white/25 cursor-not-allowed'
                }`}
              >
                {tLocal('Submit')}
              </button>
            )}
            <div className="flex gap-4 w-full">
              <button
                type="button"
                onClick={() => handleSkip()}
                className="flex-1 min-h-[44px] py-3 border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.2em] hover:bg-sakura dark:hover:bg-white hover:text-white dark:hover:text-black transition-all text-sakura-dark dark:text-white/60 font-medium flex items-center justify-center"
              >
                {tLocal('Skip')}
              </button>
              <button
                type="button"
                onClick={() => setShowSaveModal(true)}
                className="flex-1 min-h-[44px] py-3 border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.2em] hover:bg-sakura dark:hover:bg-white hover:text-white dark:hover:text-black transition-all text-sakura-dark dark:text-white/60 font-medium flex items-center justify-center"
              >
                {tLocal('Save')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setValidationError('');
                  navigateBack();
                }}
                className="flex-1 min-h-[44px] py-3 border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.2em] hover:bg-red-500 hover:text-white hover:border-red-500 transition-all text-sakura-dark dark:text-white/60 font-medium flex items-center justify-center"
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
              className="w-full min-h-[48px] py-4 bg-sakura dark:bg-white text-white dark:text-black rounded-full text-xs uppercase tracking-[0.2em] hover:bg-sakura-dark dark:hover:bg-white/90 transition-all font-bold flex items-center justify-center shadow-md dark:shadow-none"
            >
              {currentIndex + 1 >= queueLength ? tLocal('Finish') : tLocal('Next')}
            </button>
            <div className="flex gap-4 w-full">
              <button
                type="button"
                onClick={() => {
                  setValidationError('');
                  navigateBack();
                }}
                className="flex-1 min-h-[44px] py-3 border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.2em] hover:bg-white hover:text-black transition-all text-sakura-dark dark:text-white/60 font-medium flex items-center justify-center"
              >
                {tLocal('Quit')}
              </button>
              <button
                type="button"
                onClick={() => setShowSaveModal(true)}
                className="flex-1 min-h-[44px] py-3 border border-sakura/40 dark:border-white/20 rounded-full text-xs uppercase tracking-[0.2em] hover:bg-white hover:text-black transition-all text-sakura-dark dark:text-white/60 font-medium flex items-center justify-center"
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
