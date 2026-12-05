import React, { useEffect, useMemo, useState } from 'react';
import * as wanakana from 'wanakana';
import { SETTINGS_KEYS, getSetting, saveSetting } from '../../profile/utils/settingsUtils';
import { useLanguage } from '@/context/LanguageContext';
import { updateFuriganaBatch } from './FuriganaText';
import SaveProgressModal from './SaveProgressModal';
import SensesModal from './SensesModal';
import FlashcardPrompt from './FlashcardPrompt';
import FlashcardChoicePanel from './FlashcardChoicePanel';
import FlashcardRevealSection from './FlashcardRevealSection';
import { createLocalTranslator, parseCardSenses } from '../utils/flashcardHelpers';

export default function FlashcardView({ category, engineState, renderWithUnderline }) {
  const { lang } = useLanguage();
  const tLocal = useMemo(() => createLocalTranslator(lang), [lang]);

  const {
    appState,
    queue,
    currentIndex,
    status,
    initialQueueLength,
    readingInput,
    setReadingInput,
    meaningInput,
    setMeaningInput,
    validationError,
    setValidationError,
    showSaveModal,
    setShowSaveModal,
    saveName,
    setSaveName,
    saveAndQuit,
    handleVocabAnswer,
    handleSubmit,
    handleSkip,
    handleNext,
    saves,
  } = engineState;

  const [selectedOption, setSelectedOption] = useState(null);
  const [showSensesModal, setShowSensesModal] = useState(false);
  const [showFurigana, setShowFurigana] = useState(() => getSetting(SETTINGS_KEYS.SHOW_FURIGANA, true));
  const [showRomaji, setShowRomaji] = useState(() => getSetting(SETTINGS_KEYS.SHOW_ROMAJI, false));
  const [skipEnglish, setSkipEnglish] = useState(() => getSetting(SETTINGS_KEYS.SKIP_ENGLISH_MEANING, false));
  const [toastMessage, setToastMessage] = useState('');

  // Pre-compile listening audio for upcoming cards in small batches
  useEffect(() => {
    if (!queue || queue.length === 0) return;
    const urls = queue.slice(currentIndex + 1).map((c) => c?.audioUrl).filter(Boolean);
    if (urls.length === 0) return;

    const controller = new AbortController();
    (async () => {
      const BATCH_SIZE = 3;
      for (let i = 0; i < urls.length; i += BATCH_SIZE) {
        if (controller.signal.aborted) break;
        const batch = urls.slice(i, i + BATCH_SIZE);
        await Promise.all(batch.map((url) => fetch(url, { signal: controller.signal }).catch(() => {})));
      }
    })();

    return () => controller.abort();
  }, [queue]);

  useEffect(() => {
    setShowFurigana(getSetting(SETTINGS_KEYS.SHOW_FURIGANA, true));
    setShowRomaji(getSetting(SETTINGS_KEYS.SHOW_ROMAJI, false));
    setSkipEnglish(getSetting(SETTINGS_KEYS.SKIP_ENGLISH_MEANING, false));
    setShowSensesModal(false);
    setSelectedOption(null);
    window.scrollTo(0, 0);
  }, [currentIndex]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('sakura-control', { detail: { action: 'stop' } }));
    return () => {
      window.dispatchEvent(new CustomEvent('sakura-control', { detail: { action: 'normal' } }));
    };
  }, []);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3000);
  };

  const currentCard = queue[currentIndex];
  const displayCategory = currentCard ? (category === 'random' ? currentCard._source || 'kanji' : category) : '';
  const safeRenderWithUnderline = renderWithUnderline || ((t) => t);

  // Batch prefetch furigana for the entire queue when playing starts
  useEffect(() => {
    if (appState !== 'playing' || !queue || queue.length === 0) return;
    const textsToFetch = new Set();
    queue.forEach((card) => {
      if (card.text) textsToFetch.add(card.text);
      if (card.kanji) textsToFetch.add(card.kanji);
      if (card.passage) card.passage.split('\n').forEach((p) => textsToFetch.add(p));
      if (card.question) textsToFetch.add(card.question);
      if (card.title) textsToFetch.add(card.title);
      if (Array.isArray(card.options)) card.options.forEach((o) => textsToFetch.add(o));
    });
    updateFuriganaBatch(Array.from(textsToFetch));
  }, [appState, queue]);

  const isFuriganaAllowed = useMemo(() => {
    if (status !== 'idle') return true;
    if (!Array.isArray(currentCard?.options) || currentCard.options.length === 0) {
      return currentCard?.type === 'kanji_reading' || currentCard?.type === 'kanji_writing';
    }
    return true;
  }, [currentCard, status]);

  const effectiveShowFurigana = isFuriganaAllowed && showFurigana;
  const displayOptions = useMemo(() => {
    if (!currentCard || !Array.isArray(currentCard.options)) return [];
    return [...currentCard.options];
  }, [currentCard?.id, currentIndex]);

  const isSrsMode = engineState.level === 'SRS';
  const currentItemId = currentCard?.parent_id || currentCard?.id;
  const srsStats = engineState.srsSessionStats?.current ? engineState.srsSessionStats.current[currentItemId] : null;
  const currentCardSenses = useMemo(() => parseCardSenses(currentCard), [currentCard]);
  const displayExample = currentCard
    ? currentCard.example || (currentCard.examples?.length > 0 ? currentCard.examples[0] : null)
    : null;

  const playAudio = () => {
    if (status === 'idle' && displayCategory === 'kanji') {
      showToast('Audio can only be played after the question is answered.');
      return;
    }
    if (!currentCard || typeof window === 'undefined') return;
    if (displayCategory === 'listening') {
      window.dispatchEvent(new CustomEvent('otakufy-listening-toggle'));
      return;
    }

    let textToSpeak = '';
    if (currentCard.kanji) {
      textToSpeak = currentCard.kanji;
    } else if (displayCategory === 'comprehension') {
      textToSpeak = `${currentCard.title}。${currentCard.passage}`;
    } else {
      let text = currentCard.text || '';
      if (text.includes('{}') && typeof currentCard.answer === 'string') {
        text = text.replace('{}', currentCard.answer);
      }
      textToSpeak = text.replace(/_+/g, '、、、').replace(/[{}]/g, '');
    }
    if (!textToSpeak) return;

    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    utterance.lang = 'ja-JP';
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  useEffect(() => {
    if (status !== 'idle' && displayCategory !== 'listening' && typeof window !== 'undefined' && getSetting(SETTINGS_KEYS.AUTO_AUDIO, false)) {
      playAudio();
    }
  }, [status]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (showSaveModal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          setShowSaveModal(false);
        }
        return;
      }
      if (showSensesModal) {
        if (e.key === 'Escape' || e.key === 'e' || e.key === 'E') {
          e.preventDefault();
          setShowSensesModal(false);
        }
        return;
      }
      if ((e.key === 'e' || e.key === 'E') && status !== 'idle' && currentCardSenses.length > 0) {
        e.preventDefault();
        setShowSensesModal(true);
        return;
      }
      if (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA') {
        if (e.key === 'Enter' && status !== 'idle') {
          e.preventDefault();
          handleNext();
        }
        return;
      }

      if (e.key === 'Enter' && status !== 'idle') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'Enter' && status === 'idle' && displayCategory === 'listening' && selectedOption !== null) {
        e.preventDefault();
        handleVocabAnswer(selectedOption);
      } else if (e.key === 'Spacebar' || e.key === ' ') {
        e.preventDefault();
        if (status !== 'idle' || displayCategory !== 'kanji') playAudio();
        else showToast('Audio can only be played after the question is answered.');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (status === 'idle') handleSkip();
      } else if (['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        if (status === 'idle' && displayOptions.length >= parseInt(e.key, 10)) {
          const picked = displayOptions[parseInt(e.key, 10) - 1];
          if (displayCategory === 'listening') setSelectedOption(picked);
          else handleVocabAnswer(picked);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [status, displayOptions, currentCard, currentCardSenses, playAudio, showSaveModal, showSensesModal, displayCategory, selectedOption]);

  if (!currentCard) return null;

  const isChoiceCategory =
    displayCategory === 'vocabulary' ||
    displayCategory === 'grammar' ||
    displayCategory === 'comprehension' ||
    displayCategory === 'listening';

  return (
    <div className="w-full max-w-2xl mx-auto py-6 px-4 sm:px-6 animate-fade-in flex flex-col items-center min-h-screen relative z-10 font-light text-white/80">
      {displayCategory === 'kanji' && (
        <div className="absolute top-4 left-4 z-20">
          <button
            type="button"
            onClick={() => {
              const newVal = !skipEnglish;
              setSkipEnglish(newVal);
              saveSetting(SETTINGS_KEYS.SKIP_ENGLISH_MEANING, newVal);
            }}
            className={`min-h-[44px] px-4 py-2 text-xs font-bold rounded-full border transition-all flex items-center justify-center cursor-pointer ${
              skipEnglish
                ? 'bg-sakura dark:bg-white text-white dark:text-black border-sakura dark:border-white'
                : 'bg-transparent text-sakura-dark dark:text-white/60 border-sakura/40 dark:border-white/20 hover:border-sakura dark:hover:border-white/50'
            }`}
            title={tLocal('Toggle whether English meaning input is skipped')}
          >
            {tLocal('Meaning: ')}{skipEnglish ? tLocal('Skip') : tLocal('Required')}
          </button>
        </div>
      )}

      <div className="absolute top-4 right-4 flex gap-3 z-20">
        {isFuriganaAllowed && (
          <button
            type="button"
            onClick={() => setShowFurigana(!showFurigana)}
            className={`min-h-[44px] px-4 py-2 text-xs font-bold rounded-full border transition-all flex items-center justify-center ${
              showFurigana
                ? 'bg-sakura dark:bg-white text-white dark:text-black border-sakura dark:border-white'
                : 'bg-transparent text-sakura-dark dark:text-white/60 border-sakura/40 dark:border-white/20 hover:border-sakura dark:hover:border-white/50'
            }`}
          >
            {tLocal('Furigana: ')}{showFurigana ? tLocal('ON') : tLocal('OFF')}
          </button>
        )}
        <button
          type="button"
          onClick={playAudio}
          className={`min-h-[44px] min-w-[44px] px-4 py-2 text-xs font-bold rounded-full border transition-all flex items-center justify-center ${
            status === 'idle' && displayCategory === 'kanji'
              ? 'border-sakura/20 dark:border-white/10 text-sakura/40 dark:text-white/20 cursor-not-allowed'
              : 'border-sakura/40 dark:border-white/20 text-sakura-dark dark:text-white/60 hover:bg-sakura dark:hover:bg-white hover:text-white dark:hover:text-black'
          }`}
          title={tLocal('Play Audio (Spacebar)')}
        >
          {tLocal('🔊 Audio')}
        </button>
      </div>

      {toastMessage && (
        <div className="fixed bottom-10 left-1/2 transform -translate-x-1/2 bg-black/80 backdrop-blur-md border border-white/20 text-white px-6 py-3 rounded-full z-50 animate-fade-in text-xs uppercase tracking-[0.15em]">
          {toastMessage}
        </div>
      )}

      <SaveProgressModal
        showSaveModal={showSaveModal}
        setShowSaveModal={setShowSaveModal}
        saveName={saveName}
        setSaveName={setSaveName}
        saves={saves}
        saveAndQuit={saveAndQuit}
        tLocal={tLocal}
      />

      <SensesModal
        card={currentCard ? { ...currentCard, senses: currentCardSenses } : null}
        isOpen={showSensesModal}
        onClose={() => setShowSensesModal(false)}
        tLocal={tLocal}
      />

      <div className="w-full max-w-xl mx-auto flex flex-col justify-center items-center mb-2">
        <div className="text-sakura-dark dark:text-white/50 font-medium text-sm uppercase tracking-[0.2em] mb-1 mt-14 md:mt-6">
          <span className="font-bold text-sakura-dark dark:text-white">
            {Math.max(0, Math.min(initialQueueLength, initialQueueLength - (queue.length - currentIndex)))}
          </span>{' '}
          / {initialQueueLength} {tLocal('CLEARED')}
        </div>

        {isSrsMode && srsStats && srsStats.attempts > 0 && !(srsStats.attempts === 1 && srsStats.points === 1) && (
          <div className="flex flex-col items-center mt-2 opacity-80 animate-fade-in transition-all duration-500">
            <div className="text-[10px] uppercase tracking-[0.2em] mb-1 flex items-center gap-2">
              <span className="text-white">{tLocal('Points: ')}{srsStats.points || 0}</span>
              <span className="opacity-50">{tLocal('/ 4 required')}</span>
            </div>
            <div className="flex gap-1 mt-1">
              {[1, 2, 3, 4].map((point) => (
                <div
                  key={point}
                  className={`w-8 h-1.5 rounded-full transition-all duration-700 ${
                    (srsStats.points || 0) >= point ? 'bg-green-400' : 'bg-white/10'
                  }`}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="h-8 mb-4 flex items-center justify-center text-sm uppercase tracking-[0.2em] font-bold">
        {status === 'correct' && <span className="text-green-400 animate-fade-in">{tLocal('Correct')}</span>}
        {status === 'partial' && <span className="text-yellow-400 animate-fade-in">{tLocal('Partial')}</span>}
        {status === 'incorrect' && <span className="text-red-400 animate-fade-in">{tLocal('Incorrect')}</span>}
      </div>

      <div className="flex flex-col items-center justify-center w-full mb-8 min-h-[150px]">
        <FlashcardPrompt
          currentCard={currentCard}
          displayCategory={displayCategory}
          status={status}
          effectiveShowFurigana={effectiveShowFurigana}
          tLocal={tLocal}
        />
      </div>

      {isChoiceCategory ? (
        <FlashcardChoicePanel
          currentCard={currentCard}
          displayCategory={displayCategory}
          displayOptions={displayOptions}
          status={status}
          readingInput={readingInput}
          selectedOption={selectedOption}
          setSelectedOption={setSelectedOption}
          effectiveShowFurigana={effectiveShowFurigana}
          handleVocabAnswer={handleVocabAnswer}
          handleSkip={handleSkip}
          handleNext={handleNext}
          currentIndex={currentIndex}
          queueLength={queue.length}
          setShowSaveModal={setShowSaveModal}
          setValidationError={setValidationError}
          navigateBack={engineState.navigateBack}
          tLocal={tLocal}
        />
      ) : (
        <form onSubmit={handleSubmit} className="w-full max-w-sm flex flex-col relative">
          {validationError && (
            <div className="absolute -top-8 left-0 right-0 text-center text-red-400 text-xs tracking-widest uppercase animate-fade-in">
              {validationError}
            </div>
          )}

          <div className="flex flex-col mb-8">
            <input
              id="reading-input"
              type="text"
              placeholder={tLocal('Reading (Romaji / Kana)')}
              value={readingInput}
              onChange={(e) => setReadingInput(wanakana.toKana(e.target.value.toLowerCase(), { IMEMode: true }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !skipEnglish) {
                  e.preventDefault();
                  document.getElementById('meaning-input')?.focus();
                }
              }}
              disabled={status !== 'idle' || showSaveModal}
              autoFocus
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck="false"
              className="w-full bg-transparent border-b border-[var(--strong-border)] dark:border-white/25 py-3 text-center text-[21px] font-medium text-[var(--foreground)] placeholder:text-[var(--foreground)]/35 focus:outline-none focus:border-[var(--foreground)] transition-colors disabled:opacity-50"
            />
          </div>

          {!skipEnglish && (
            <div className="flex flex-col mb-10">
              <input
                id="meaning-input"
                type="text"
                placeholder={tLocal('English Meaning')}
                value={meaningInput}
                onChange={(e) => setMeaningInput(e.target.value)}
                disabled={status !== 'idle' || showSaveModal}
                className="w-full bg-transparent border-b border-[var(--strong-border)] dark:border-white/25 py-3 text-center text-[21px] font-medium text-[var(--foreground)] placeholder:text-[var(--foreground)]/35 focus:outline-none focus:border-[var(--foreground)] transition-colors disabled:opacity-50"
              />
            </div>
          )}

          <div className="flex justify-center w-full">
            {status === 'idle' ? (
              <div className="flex flex-col gap-4 w-full">
                <p className="text-center text-[13px] uppercase tracking-widest text-[var(--foreground)] font-bold mb-0 mt-3">
                  <kbd className="px-2 py-0.5 border border-[var(--strong-border)] dark:border-white/25 rounded mx-1 bg-sakura/10 dark:bg-transparent font-mono font-bold text-[var(--foreground)]">Enter</kbd>{' '}
                  {tLocal('Submit')} &nbsp;•&nbsp;
                  <kbd className="inline-flex items-center justify-center px-2 py-1 border border-[var(--strong-border)] dark:border-white/25 rounded mx-1 bg-sakura/10 dark:bg-transparent align-middle text-[var(--foreground)]">
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12h14" />
                      <path d="m13 6 6 6-6 6" />
                    </svg>
                  </kbd>{' '}
                  {tLocal('Skip')}
                </p>
                <div className="flex gap-6 w-full">
                  <button
                    type="submit"
                    className="flex-1 py-3 border border-sakura dark:border-white/25 rounded-full text-[15px] uppercase tracking-[0.2em] bg-sakura dark:bg-transparent text-white hover:bg-sakura-dark dark:hover:bg-white dark:hover:text-black transition-all font-bold shadow-md dark:shadow-none"
                  >
                    {tLocal('Submit')}
                  </button>
                  <button
                    type="button"
                    onClick={handleSkip}
                    className="flex-1 py-3 border border-[var(--strong-border)] dark:border-white/25 rounded-full text-[15px] uppercase tracking-[0.2em] hover:bg-sakura dark:hover:bg-white hover:text-white dark:hover:text-black transition-all text-[var(--foreground)] font-bold"
                  >
                    {tLocal('Skip')}
                  </button>
                </div>
                <div className="flex gap-4 w-full">
                  <button
                    type="button"
                    onClick={() => {
                      setValidationError('');
                      engineState.navigateBack();
                    }}
                    className="flex-1 py-3 border border-[var(--strong-border)] dark:border-white/25 rounded-full text-[15px] uppercase tracking-[0.2em] hover:bg-red-500 hover:text-white hover:border-red-500 transition-all text-[var(--foreground)] font-bold"
                  >
                    {tLocal('Quit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSaveModal(true)}
                    className="flex-1 py-3 border border-[var(--strong-border)] dark:border-white/25 rounded-full text-[15px] uppercase tracking-[0.2em] hover:bg-sakura dark:hover:bg-white hover:text-white dark:hover:text-black transition-all text-[var(--foreground)] font-bold"
                  >
                    {tLocal('Save')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 w-full">
                <p className="text-center text-[13px] uppercase tracking-widest text-[var(--foreground)] font-bold mb-0">
                  <kbd className="px-2 py-0.5 border border-[var(--strong-border)] dark:border-white/25 rounded mx-1 bg-sakura/10 dark:bg-transparent font-mono font-bold text-[var(--foreground)]">Enter</kbd>{' '}
                  {tLocal('Next')}
                </p>
                <button
                  type="button"
                  onClick={handleNext}
                  className="w-full py-4 bg-sakura dark:bg-white text-white dark:text-black rounded-full text-[15px] uppercase tracking-[0.2em] hover:bg-sakura-dark dark:hover:bg-white/90 transition-all font-bold shadow-md dark:shadow-none"
                >
                  {currentIndex + 1 >= queue.length ? tLocal('Finish') : tLocal('Next')}
                </button>
              </div>
            )}
          </div>
        </form>
      )}

      <FlashcardRevealSection
        currentCard={currentCard}
        displayCategory={displayCategory}
        status={status}
        effectiveShowFurigana={effectiveShowFurigana}
        showRomaji={showRomaji}
        currentCardSenses={currentCardSenses}
        displayExample={displayExample}
        safeRenderWithUnderline={safeRenderWithUnderline}
        setShowSensesModal={setShowSensesModal}
        tLocal={tLocal}
      />
    </div>
  );
}
