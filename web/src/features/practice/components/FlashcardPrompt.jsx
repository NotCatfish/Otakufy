"use client";

import React from 'react';
import { FuriganaText } from './FuriganaText';
import ListeningPlayer from './ListeningPlayer';
import { getPrimaryKana, renderVocabText } from '../utils/flashcardHelpers';

export default function FlashcardPrompt({
  currentCard,
  displayCategory,
  status,
  effectiveShowFurigana,
  tLocal,
}) {
  const isChoiceCategory =
    displayCategory === 'vocabulary' ||
    displayCategory === 'grammar' ||
    displayCategory === 'comprehension' ||
    displayCategory === 'listening';

  if (isChoiceCategory) {
    return (
      <div className="flex flex-col items-center w-full max-w-4xl text-center">
        {displayCategory !== 'listening' && (
          <span className="text-sm uppercase tracking-[0.3em] text-sakura-dark/40 dark:text-white/40 mb-6">
            {tLocal(currentCard.type) !== currentCard.type
              ? tLocal(currentCard.type)
              : (currentCard.type || '').replace(/_/g, ' ')}
          </span>
        )}

        {displayCategory === 'listening' && (
          <div className="w-full flex flex-col items-center gap-6 mb-4">
            <ListeningPlayer audioUrl={currentCard.audioUrl} status={status} tLocal={tLocal} />
            <p className="text-xs uppercase tracking-[0.18em] text-[var(--muted-text)]">
              {tLocal('Listen to the audio and select the best answer.')}
            </p>
          </div>
        )}

        {displayCategory === 'comprehension' && (
          <div className="w-full bg-sakura/5 dark:bg-black/40 border border-sakura/20 dark:border-white/10 rounded-xl p-5 md:p-8 mb-8 text-left relative overflow-hidden flex flex-col max-h-[40vh] sm:max-h-[50vh] shadow-inner">
            <div className="flex-shrink-0">
              <h3 className="text-xl sm:text-2xl font-bold text-sakura-dark dark:text-white mb-4 border-b border-sakura/20 dark:border-white/10 pb-3 tracking-wide">
                <FuriganaText text={currentCard.title} showFurigana={effectiveShowFurigana} />
              </h3>
            </div>
            <div
              className="overflow-y-auto pr-3 -mr-3 pb-6 custom-scrollbar"
              style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.2) transparent' }}
            >
              {currentCard.passage.split('\n').map((para, i) => (
                <p
                  key={i}
                  className={`mb-5 last:mb-0 text-base sm:text-lg md:text-xl font-light tracking-wide text-sakura-dark/90 dark:text-white/90 ${
                    effectiveShowFurigana ? 'leading-[2.5] md:leading-[2.2]' : 'leading-[1.8]'
                  }`}
                >
                  <FuriganaText text={para} showFurigana={effectiveShowFurigana} />
                </p>
              ))}
            </div>
            <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-[var(--background)] to-transparent pointer-events-none rounded-b-xl opacity-50" />
          </div>
        )}

        {displayCategory === 'listening' ? null : currentCard.type === 'usage' ? (
          <span
            className={`font-normal mb-4 tracking-wider text-sakura dark:text-white dark:font-light ${
              effectiveShowFurigana ? 'leading-[2.2] md:leading-[1.8]' : 'leading-tight'
            } ${
              (currentCard.text || '').length > 25
                ? 'text-xl sm:text-2xl'
                : (currentCard.text || '').length > 15
                ? 'text-2xl sm:text-3xl'
                : (currentCard.text || '').length > 8
                ? 'text-4xl sm:text-5xl'
                : 'text-6xl sm:text-7xl'
            }`}
          >
            {renderVocabText(currentCard.text, effectiveShowFurigana)}
          </span>
        ) : displayCategory === 'comprehension' ? (
          <div
            className={`font-normal dark:font-light tracking-wider text-sakura-dark dark:text-white/90 ${
              effectiveShowFurigana ? 'leading-[2.2] md:leading-[1.8]' : 'leading-relaxed'
            } ${
              (currentCard.text || currentCard.question || '').length > 50
                ? 'text-lg sm:text-xl'
                : 'text-2xl sm:text-3xl'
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
              effectiveShowFurigana ? 'leading-[2.2] md:leading-[1.8]' : 'leading-relaxed'
            } ${
              (currentCard.text || '').length > 30
                ? 'text-xl sm:text-2xl'
                : (currentCard.text || '').length > 15
                ? 'text-2xl sm:text-3xl'
                : (currentCard.text || '').length > 8
                ? 'text-3xl sm:text-4xl'
                : 'text-4xl sm:text-5xl'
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
      ? '2.5rem'
      : cardText.length > 4
      ? '4rem'
      : cardText.length > 2
      ? '6rem'
      : '8rem';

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
      className={`font-normal transition-all duration-700 ${statusColor} dark:font-light mb-0`}
      style={{ fontSize, lineHeight: '1.5' }}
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
