"use client";

import React, { useState } from 'react';
import { FuriganaText } from './FuriganaText';
import ListeningPlayer from './ListeningPlayer';
import { getPrimaryKana, renderVocabText } from '../utils/flashcardHelpers';

export default function FlashcardPrompt({
  currentCard,
  displayCategory,
  status,
  effectiveShowFurigana,
  resolveAudioUrl,
  tLocal,
}) {
  const cardKey = `${currentCard?.id ?? ''}:${currentCard?.title ?? ''}`;
  const [expandedCardKey, setExpandedCardKey] = useState(null);
  const isPassageExpanded = expandedCardKey === cardKey;
  const setIsPassageExpanded = (next) => {
    const resolved = typeof next === 'function' ? next(isPassageExpanded) : next;
    setExpandedCardKey(resolved ? cardKey : null);
  };

  const isChoiceCategory =
    displayCategory === 'vocabulary' ||
    displayCategory === 'grammar' ||
    displayCategory === 'comprehension' ||
    displayCategory === 'listening';

  if (isChoiceCategory) {
    return (
      <div className="flex flex-col items-center w-full max-w-4xl text-center">
        {displayCategory !== 'listening' && (
          <span className="text-xs sm:text-sm uppercase tracking-[0.25em] sm:tracking-[0.3em] text-sakura-dark/40 dark:text-white/40 mb-2 sm:mb-6">
            {tLocal(currentCard.type) !== currentCard.type
              ? tLocal(currentCard.type)
              : (currentCard.type || '').replace(/_/g, ' ')}
          </span>
        )}

        {displayCategory === 'listening' && (
          <div className="w-full flex flex-col items-center gap-4 sm:gap-6 mb-2 sm:mb-4">
            <ListeningPlayer
              audioUrl={resolveAudioUrl ? resolveAudioUrl(currentCard.audioUrl) : currentCard.audioUrl}
              status={status}
              tLocal={tLocal}
            />
            <p className="text-[11px] sm:text-xs uppercase tracking-[0.16em] sm:tracking-[0.18em] text-[var(--muted-text)]">
              {tLocal('Listen to the audio and select the best answer.')}
            </p>
          </div>
        )}

        {displayCategory === 'comprehension' && (
          <div
            className={`w-full bg-[var(--card-bg)] dark:bg-[#262626] border border-sakura/20 dark:border-white/15 rounded-xl p-3.5 sm:p-5 md:p-8 mb-3 sm:mb-8 text-left relative overflow-hidden flex flex-col ${
              isPassageExpanded ? 'max-h-[55vh]' : 'max-h-[28vh]'
            } sm:max-h-[50vh] shadow-inner transition-all`}
          >
            <div className="flex-shrink-0 flex items-center justify-between gap-2 mb-2.5 sm:mb-4 border-b border-sakura/20 dark:border-white/15 pb-2 sm:pb-3">
              <h3 className="text-base sm:text-xl md:text-2xl font-bold text-sakura-dark dark:text-white tracking-wide">
                <FuriganaText text={currentCard.title} showFurigana={effectiveShowFurigana} />
              </h3>
              <button
                type="button"
                onClick={() => setIsPassageExpanded((prev) => !prev)}
                className="sm:hidden shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] px-2.5 py-1 rounded-full border border-white/20 text-white/75 hover:text-white"
              >
                {isPassageExpanded ? tLocal('Collapse') : tLocal('Expand')}
              </button>
            </div>
            <div
              className="overflow-y-auto pr-2 sm:pr-3 -mr-2 sm:-mr-3 pb-4 sm:pb-6 custom-scrollbar"
              style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.2) transparent' }}
            >
              {currentCard.passage.split('\n').map((para, i) => (
                <p
                  key={i}
                  className={`mb-3 sm:mb-5 last:mb-0 text-[14px] sm:text-lg md:text-xl font-light tracking-wide text-sakura-dark/90 dark:text-white/90 ${
                    effectiveShowFurigana ? 'leading-[1.95] sm:leading-[2.5] md:leading-[2.2]' : 'leading-[1.7] sm:leading-[1.8]'
                  }`}
                >
                  <FuriganaText text={para} showFurigana={effectiveShowFurigana} />
                </p>
              ))}
            </div>
            <div className="absolute bottom-0 left-0 right-0 h-8 sm:h-12 bg-gradient-to-t from-[var(--card-bg)] dark:from-[#262626] to-transparent pointer-events-none rounded-b-xl opacity-70" />
          </div>
        )}

        {displayCategory === 'listening' ? null : currentCard.type === 'usage' ? (
          <span
            className={`font-normal mb-2 sm:mb-4 tracking-wider text-sakura dark:text-white dark:font-light ${
              effectiveShowFurigana ? 'leading-[1.9] sm:leading-[2.2] md:leading-[1.8]' : 'leading-tight'
            } ${
              (currentCard.text || '').length > 25
                ? 'text-base sm:text-xl md:text-2xl'
                : (currentCard.text || '').length > 15
                ? 'text-lg sm:text-2xl md:text-3xl'
                : (currentCard.text || '').length > 8
                ? 'text-2xl sm:text-4xl md:text-5xl'
                : 'text-4xl sm:text-6xl md:text-7xl'
            }`}
          >
            {renderVocabText(currentCard.text, effectiveShowFurigana)}
          </span>
        ) : displayCategory === 'comprehension' ? (
          <div
            className={`font-normal dark:font-light tracking-wide text-sakura-dark dark:text-white/90 ${
              effectiveShowFurigana ? 'leading-[1.85] sm:leading-[2.2] md:leading-[1.8]' : 'leading-snug sm:leading-relaxed'
            } ${
              (currentCard.text || currentCard.question || '').length > 50
                ? 'text-[15px] sm:text-lg md:text-xl'
                : 'text-base sm:text-2xl md:text-3xl'
            }`}
          >
            <FuriganaText
              text={currentCard.text || currentCard.question}
              showFurigana={effectiveShowFurigana}
            />
          </div>
        ) : (
          <p
            className={`font-light tracking-wide text-sakura-dark dark:text-white ${
              effectiveShowFurigana ? 'leading-[1.9] sm:leading-[2.2] md:leading-[1.8]' : 'leading-snug sm:leading-relaxed'
            } ${
              (currentCard.text || '').length > 30
                ? 'text-base sm:text-xl md:text-2xl'
                : (currentCard.text || '').length > 15
                ? 'text-lg sm:text-2xl md:text-3xl'
                : (currentCard.text || '').length > 8
                ? 'text-2xl sm:text-3xl md:text-4xl'
                : 'text-3xl sm:text-4xl md:text-5xl'
            }`}
          >
            {renderVocabText(currentCard.text, effectiveShowFurigana)}
          </p>
        )}
      </div>
    );
  }

  const cardText = currentCard.kanji || currentCard.text || '';
  const fontSize =
    cardText.length > 20
      ? 'clamp(1.35rem, 5vw, 2.5rem)'
      : cardText.length > 4
      ? 'clamp(2rem, 8vw, 4rem)'
      : cardText.length > 2
      ? 'clamp(2.75rem, 11vw, 6rem)'
      : 'clamp(3.25rem, 14vw, 8rem)';

  const statusColor =
    status === 'correct'
      ? 'text-green-500 dark:text-green-400'
      : status === 'partial'
      ? 'text-yellow-500 dark:text-yellow-400'
      : status === 'incorrect'
      ? 'text-red-500 dark:text-red-400'
      : 'text-sakura dark:text-white';

  return (
    <span
      className={`font-normal transition-all duration-700 ${statusColor} dark:font-light mb-0 max-w-full break-words`}
      style={{ fontSize, lineHeight: '1.35' }}
    >
      {currentCard.type === 'kanji_reading' || currentCard.type === 'kanji_writing' ? (
        cardText.split(/(\(.*?\)|（.*?）)/g).map((part, i) =>
          part.startsWith('(') || part.startsWith('（') ? (
            <span key={i} className="font-bold opacity-90">
              {part}
            </span>
          ) : (
            <FuriganaText key={i} text={part} showFurigana={effectiveShowFurigana} />
          )
        )
      ) : (
        <FuriganaText
          text={cardText}
          showFurigana={effectiveShowFurigana}
          fallbackReading={getPrimaryKana(currentCard)}
        />
      )}
    </span>
  );
}
