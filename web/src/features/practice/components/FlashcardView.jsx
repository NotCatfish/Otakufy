import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as wanakana from 'wanakana';
import { toRomaji } from 'wanakana';
import { SETTINGS_KEYS, getSetting, saveSetting } from '../../profile/utils/settingsUtils';
import { useLanguage } from '@/context/LanguageContext';
import { updateFuriganaBatch } from './FuriganaText';
import SaveProgressModal from './SaveProgressModal';
import SensesModal from './SensesModal';
import FlashcardPrompt from './FlashcardPrompt';
import FlashcardChoicePanel from './FlashcardChoicePanel';
import FlashcardRevealSection from './FlashcardRevealSection';
import KanjiQuizFeed from './KanjiQuizFeed';
import { createLocalTranslator, getDisplayMeaning, getDisplayReading, parseCardSenses, renderVocabText } from '../utils/flashcardHelpers';
import { getAuthHeaders } from '../services/deckCacheService';
import { useFlashcardAudio } from '../hooks/useFlashcardAudio';

function collectUnseenCardTexts(card, seenKeys) {
  if (!card) return [];
  const cardKey = String(card.id || card.kanji || card.text || card.question || '');
  if (!cardKey || seenKeys.has(cardKey)) return [];
  seenKeys.add(cardKey);
  const texts = [];
  if (card.text) texts.push(card.text);
  if (card.kanji) texts.push(card.kanji);
  if (card.passage) card.passage.split('\n').forEach((p) => p && texts.push(p));
  if (card.question) texts.push(card.question);
  if (card.title) texts.push(card.title);
  if (Array.isArray(card.options)) card.options.forEach((o) => o && texts.push(o));
  if (card.example?.ja) texts.push(card.example.ja);
  if (Array.isArray(card.examples) && card.examples[0]?.ja) texts.push(card.examples[0].ja);
  if (Array.isArray(card.dialogue)) {
    card.dialogue.forEach((turn) => turn?.text && texts.push(turn.text));
  }
  return texts;
}

export default function FlashcardView({ category, engineState, renderWithUnderline, onRequestQuit }) {
  const { lang } = useLanguage();
  const tLocal = useMemo(() => createLocalTranslator(lang), [lang]);
  const requestQuit = onRequestQuit || engineState.navigateBack;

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
    isGrading = false,
  } = engineState;

  const [selectedChoiceState, setSelectedChoiceState] = useState({ index: -1, option: null });
  const [showSensesModal, setShowSensesModal] = useState(false);
  const [flipState, setFlipState] = useState({ key: '', value: null });
  const [autoFlipMobile, setAutoFlipMobile] = useState(() => getSetting(SETTINGS_KEYS.AUTO_FLIP_MOBILE, true));
  const [showFurigana, setShowFurigana] = useState(() => getSetting(SETTINGS_KEYS.SHOW_FURIGANA, true));
  const [showRomaji, setShowRomaji] = useState(() => getSetting(SETTINGS_KEYS.SHOW_ROMAJI, false));
  const [skipEnglish, setSkipEnglish] = useState(() => getSetting(SETTINGS_KEYS.SKIP_ENGLISH_MEANING, false));
  const [toastMessage, setToastMessage] = useState('');
  const [kanjiHistory, setKanjiHistory] = useState([]);
  const [inspectedCard, setInspectedCard] = useState(null);
  const readingInputRef = useRef(null);
  const submitButtonClickedRef = useRef(false);
  const preloadedFuriganaKeysRef = useRef(new Set());
  const lastTurnSkippedRef = useRef(false);
  const recordedTurnKeyRef = useRef('');
  const historyAudioRef = useRef(null);

  const currentCard = queue[currentIndex];
  const displayCategory = currentCard ? (category === 'random' ? currentCard._source || 'kanji' : category) : '';
  const isKanjiFeed = category === 'kanji' || category === 'kana';
  const isChoiceCategory =
    displayCategory === 'vocabulary' ||
    displayCategory === 'grammar' ||
    displayCategory === 'comprehension' ||
    displayCategory === 'listening';
  const effectiveSkipEnglish = displayCategory === 'kana' ? true : skipEnglish;
  const cardFlipKey = `${currentCard?.id ?? ''}:${currentIndex}`;
  const isMobileCardFlipped =
    flipState.key === cardFlipKey && flipState.value !== null
      ? flipState.value
      : status !== 'idle' && autoFlipMobile;
  const setIsMobileCardFlipped = (next) => {
    const resolved = typeof next === 'function' ? next(isMobileCardFlipped) : next;
    setFlipState({ key: cardFlipKey, value: Boolean(resolved) });
  };
  const selectedOption = selectedChoiceState.index === currentIndex ? selectedChoiceState.option : null;
  const setSelectedOption = (opt) => setSelectedChoiceState({ index: currentIndex, option: opt });

  const getCardAudioUrl = (card) => {
    if (!card) return null;
    if (card.audioUrl) return card.audioUrl;
    const cardCat = category === 'random' ? card._source || 'kanji' : category;
    let textToSpeak = '';
    if (card.kanji) {
      textToSpeak = card.kanji;
    } else if (cardCat === 'comprehension') {
      textToSpeak = `${card.title || ''}。${card.passage || ''}`;
    } else {
      let text = card.text || '';
      if (text.includes('{}') && typeof card.answer === 'string') {
        text = text.replace('{}', card.answer);
      }
      textToSpeak = text.replace(/_+/g, '、、、').replace(/[{}]/g, '');
    }
    textToSpeak = (textToSpeak || '').trim();
    if (!textToSpeak) return null;
    const cardId = encodeURIComponent(String(card.parent_id || card.id || ''));
    const qsCat = encodeURIComponent(String(cardCat || 'kanji'));
    return `/api/listening/tts?text=${encodeURIComponent(textToSpeak.slice(0, 600))}&cat=${qsCat}&id=${cardId}`;
  };

  const { playAudio, stopAudio, resolveAudioUrl } = useFlashcardAudio({
    appState,
    queue,
    currentIndex,
    currentCard,
    category,
    displayCategory,
    status,
    getCardAudioUrl,
    getAuthHeaders,
    onKanjiLockedToast: (msg) => showToast(msg),
  });

  useEffect(() => {
    submitButtonClickedRef.current = false;
    stopAudio();
    if (!isKanjiFeed) window.scrollTo(0, 0);
  }, [currentIndex, isKanjiFeed]);

  const playHistoryCardAudio = async (card) => {
    const url = getCardAudioUrl(card);
    if (!url) return;
    try {
      stopAudio();
      if (historyAudioRef.current) {
        historyAudioRef.current.pause();
        historyAudioRef.current = null;
      }
      const headers = await getAuthHeaders();
      const res = await fetch(url, { headers });
      if (!res.ok) return;
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const audio = new Audio(objUrl);
      historyAudioRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(objUrl);
      audio.onerror = () => URL.revokeObjectURL(objUrl);
      await audio.play();
    } catch {}
  };

  useEffect(() => {
    return () => {
      if (historyAudioRef.current) {
        historyAudioRef.current.pause();
        historyAudioRef.current = null;
      }
    };
  }, []);

  const handleNextAndKeepKeyboard = () => {
    submitButtonClickedRef.current = false;
    if (!isChoiceCategory && readingInputRef.current) {
      readingInputRef.current.disabled = false;
      readingInputRef.current.readOnly = false;
      readingInputRef.current.tabIndex = 0;
      readingInputRef.current.focus({ preventScroll: true });
    }
    handleNext();
    if (!isChoiceCategory && readingInputRef.current) {
      requestAnimationFrame(() => {
        if (readingInputRef.current) {
          readingInputRef.current.disabled = false;
          readingInputRef.current.focus({ preventScroll: true });
        }
      });
    }
  };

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

  const safeRenderWithUnderline = renderWithUnderline || ((t) => t);

  // Rolling 5-question furigana prefetcher (prompt, options, answer examples & dialogue)
  useEffect(() => {
    if (appState !== 'playing' || !Array.isArray(queue) || queue.length === 0) return;
    const seenKeys = preloadedFuriganaKeysRef.current;
    const windowCards = queue.slice(currentIndex, currentIndex + 6);
    const currentTexts = collectUnseenCardTexts(windowCards[0], seenKeys);
    if (currentTexts.length > 0) {
      updateFuriganaBatch(Array.from(new Set(currentTexts)));
    }

    const upcomingTexts = new Set();
    windowCards.slice(1).forEach((card) => {
      collectUnseenCardTexts(card, seenKeys).forEach((t) => upcomingTexts.add(t));
    });
    if (upcomingTexts.size > 0) {
      updateFuriganaBatch(Array.from(upcomingTexts));
    }
  }, [appState, queue, currentIndex]);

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

  const handleKanjiAwareSkip = () => {
    if (isKanjiFeed) lastTurnSkippedRef.current = true;
    handleSkip();
  };

  const handleSkipRef = useRef(handleKanjiAwareSkip);
  const handleNextRef = useRef(handleNextAndKeepKeyboard);
  useEffect(() => {
    handleSkipRef.current = handleKanjiAwareSkip;
    handleNextRef.current = handleNextAndKeepKeyboard;
  });

  // In Kanji Kotoba-style rapid-fire feed, append compact result card & auto-advance immediately
  useEffect(() => {
    if (!isKanjiFeed || status === 'idle' || !currentCard) return;
    const turnKey = `${currentCard.id}:${currentIndex}:${status}`;
    if (recordedTurnKeyRef.current === turnKey) return;
    recordedTurnKeyRef.current = turnKey;
    const wasSkipped = lastTurnSkippedRef.current;
    lastTurnSkippedRef.current = false;

    const entry = {
      uid: `${turnKey}:${Date.now()}`,
      card: currentCard,
      status,
      userReading: readingInput,
      userMeaning: meaningInput,
      wasSkipped,
      senses: currentCardSenses,
      example: displayExample,
    };

    const timer = setTimeout(() => {
      setKanjiHistory((prev) => [...prev.slice(-29), entry]);
      handleNextRef.current?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [isKanjiFeed, status, currentCard, currentIndex, readingInput, meaningInput, currentCardSenses, displayExample]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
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
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        if (e.key === 'Enter' && status !== 'idle') {
          e.preventDefault();
          handleNextRef.current?.();
        } else if (e.key === 'ArrowRight' && status === 'idle') {
          const el = document.activeElement;
          const valueLen = typeof el.value === 'string' ? el.value.length : 0;
          const atEnd =
            typeof el.selectionStart === 'number' &&
            typeof el.selectionEnd === 'number' &&
            el.selectionStart === valueLen &&
            el.selectionEnd === valueLen;
          if (valueLen === 0 || atEnd) {
            e.preventDefault();
            handleSkipRef.current?.();
          }
        }
        return;
      }

      if (e.key === 'Enter' && status !== 'idle') {
        e.preventDefault();
        handleNextRef.current?.();
      } else if (e.key === 'Enter' && status === 'idle' && displayCategory === 'listening' && selectedOption !== null) {
        e.preventDefault();
        handleVocabAnswer(selectedOption);
      } else if (e.key === 'Spacebar' || e.key === ' ') {
        e.preventDefault();
        if (status !== 'idle' || (displayCategory !== 'kanji' && displayCategory !== 'kana')) playAudio();
        else showToast('Audio can only be played after the question is answered.');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (status === 'idle') handleSkipRef.current?.();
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

  return (
    <div className="w-full max-w-2xl mx-auto py-3 sm:py-6 px-3.5 sm:px-6 animate-fade-in flex flex-col items-center min-h-[calc(100dvh-72px)] sm:min-h-screen relative z-10 font-light text-white/80 overflow-x-hidden">
      <div className="w-full grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between gap-2 mb-3 sm:mb-4 z-20">
        {displayCategory === 'kanji' && (
          <button
            type="button"
            onClick={() => {
              const newVal = !skipEnglish;
              setSkipEnglish(newVal);
              saveSetting(SETTINGS_KEYS.SKIP_ENGLISH_MEANING, newVal);
            }}
            className={`min-h-[36px] sm:min-h-[42px] px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs font-bold rounded-full border transition-all flex items-center justify-center cursor-pointer whitespace-nowrap ${
              skipEnglish
                ? 'bg-[var(--foreground)] text-[var(--background)] border-[var(--foreground)] dark:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:text-white dark:border-[var(--heading-color)]'
                : 'bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white border-[var(--strong-border)] dark:border-white/20 hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)]'
            }`}
            title={tLocal('Toggle whether English meaning input is skipped')}
          >
            {tLocal('Meaning: ')}{skipEnglish ? tLocal('Skip') : tLocal('Required')}
          </button>
        )}

        {!isChoiceCategory && !isKanjiFeed && (
          <button
            type="button"
            onClick={() => {
              const newVal = !autoFlipMobile;
              setAutoFlipMobile(newVal);
              saveSetting(SETTINGS_KEYS.AUTO_FLIP_MOBILE, newVal);
            }}
            className={`min-h-[36px] sm:min-h-[42px] px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs font-bold rounded-full border transition-all flex items-center justify-center cursor-pointer whitespace-nowrap ${
              autoFlipMobile
                ? 'bg-[var(--foreground)] text-[var(--background)] border-[var(--foreground)] dark:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:text-white dark:border-[var(--heading-color)]'
                : 'bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white border-[var(--strong-border)] dark:border-white/20 hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)]'
            }`}
            title={tLocal('Toggle auto-flipping the answer card on submit')}
          >
            {tLocal('Auto-Flip: ')}{autoFlipMobile ? tLocal('ON') : tLocal('OFF')}
          </button>
        )}

        <div className="contents sm:flex sm:items-center sm:gap-3 sm:ml-auto">
          {isFuriganaAllowed && (
            <button
              type="button"
              onClick={() => setShowFurigana(!showFurigana)}
              className={`min-h-[36px] sm:min-h-[42px] px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs font-bold rounded-full border transition-all flex items-center justify-center cursor-pointer whitespace-nowrap ${
                showFurigana
                  ? 'bg-[var(--foreground)] text-[var(--background)] border-[var(--foreground)] dark:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:text-white dark:border-[var(--heading-color)]'
                  : 'bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white border-[var(--strong-border)] dark:border-white/20 hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)]'
              }`}
            >
              {tLocal('Furigana: ')}{showFurigana ? tLocal('ON') : tLocal('OFF')}
            </button>
          )}
          <button
            type="button"
            onClick={playAudio}
            className={`min-h-[36px] sm:min-h-[42px] min-w-[36px] sm:min-w-[42px] px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs font-bold rounded-full border transition-all flex items-center justify-center whitespace-nowrap ${
              status === 'idle' && (displayCategory === 'kanji' || displayCategory === 'kana')
                ? 'bg-[var(--card-bg)] dark:bg-[#262626] border-[var(--strong-border)]/50 dark:border-white/10 text-[var(--muted-text)] dark:text-white/25 cursor-not-allowed opacity-60'
                : 'bg-[var(--card-bg)] dark:bg-[#262626] border-[var(--strong-border)] dark:border-white/20 text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] cursor-pointer'
            }`}
            title={tLocal('Play Audio (Spacebar)')}
          >
            {tLocal('🔊 Audio')}
          </button>
        </div>
      </div>

      {toastMessage && (
        <div className="fixed bottom-5 sm:bottom-8 left-1/2 -translate-x-1/2 w-[calc(100vw-2rem)] sm:w-auto max-w-md bg-[#161618]/95 backdrop-blur-md border border-white/15 shadow-xl text-white/90 px-4 py-2.5 sm:px-5 sm:py-3 rounded-2xl sm:rounded-full z-50 animate-fade-in flex items-center justify-center gap-2.5 text-center text-xs sm:text-[13px] font-medium tracking-wide leading-snug">
          <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
          <span>{toastMessage}</span>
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
        card={
          inspectedCard
            ? { ...inspectedCard.card, senses: inspectedCard.senses, example: inspectedCard.example }
            : currentCard
              ? { ...currentCard, senses: currentCardSenses }
              : null
        }
        isOpen={showSensesModal}
        onClose={() => {
          setShowSensesModal(false);
          setInspectedCard(null);
          if (isKanjiFeed && readingInputRef.current) {
            requestAnimationFrame(() => readingInputRef.current?.focus({ preventScroll: true }));
          }
        }}
        tLocal={tLocal}
      />

      <div className="w-full max-w-xl mx-auto flex flex-col justify-center items-center mb-1 sm:mb-2">
        <div className="text-sakura-dark dark:text-white/50 font-medium text-xs sm:text-sm uppercase tracking-[0.2em] mb-1 mt-1 sm:mt-2">
          <span className="font-bold text-sakura-dark dark:text-white">
            {(() => {
              if (!Array.isArray(queue) || queue.length === 0 || currentIndex <= 0) return 0;
              const remainingIds = new Set();
              for (let i = currentIndex; i < queue.length; i += 1) {
                if (queue[i]?.id != null) remainingIds.add(String(queue[i].id));
              }
              const clearedIds = new Set();
              const limit = Math.min(currentIndex, queue.length);
              for (let i = 0; i < limit; i += 1) {
                const id = queue[i]?.id;
                if (id != null && !remainingIds.has(String(id))) clearedIds.add(String(id));
              }
              return Math.min(initialQueueLength || clearedIds.size, clearedIds.size);
            })()}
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

      {isKanjiFeed ? (
        <KanjiQuizFeed
          category={category}
          history={kanjiHistory}
          currentCard={currentCard}
          levelLabel={engineState.level || currentCard?.jlpt_level || (category === 'kana' ? 'Kana' : 'N5')}
          status={status}
          skipEnglish={effectiveSkipEnglish}
          showRomaji={showRomaji}
          effectiveShowFurigana={effectiveShowFurigana}
          resolveAudioUrl={resolveAudioUrl}
          onSelectHistoryCard={(entry) => {
            setInspectedCard(entry);
            setShowSensesModal(true);
          }}
          onPlayCardAudio={playHistoryCardAudio}
          tLocal={tLocal}
        >
          <form
            onSubmit={(e) => {
              if (status !== 'idle') {
                e.preventDefault();
                handleNextAndKeepKeyboard();
                return;
              }
              const viaSubmitButton = submitButtonClickedRef.current;
              submitButtonClickedRef.current = false;

              if (!viaSubmitButton && !effectiveSkipEnglish && document.activeElement?.id === 'reading-input') {
                e.preventDefault();
                document.getElementById('meaning-input')?.focus({ preventScroll: true });
                return;
              }

              handleSubmit(e);
            }}
            className="w-full max-w-md flex flex-col relative"
          >
            {validationError && (
              <div className="mb-2 text-center text-red-400 text-xs tracking-widest uppercase animate-fade-in">
                {validationError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 mb-3">
              <input
                ref={readingInputRef}
                id="reading-input"
                type="text"
                inputMode="text"
                enterKeyHint={effectiveSkipEnglish ? 'send' : 'next'}
                placeholder={tLocal('Reading (Romaji / Kana)')}
                value={readingInput}
                onChange={(e) => {
                  if (status !== 'idle' || showSaveModal) return;
                  setReadingInput(wanakana.toKana(e.target.value.toLowerCase(), { IMEMode: true }));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && status === 'idle' && !effectiveSkipEnglish) {
                    e.preventDefault();
                    document.getElementById('meaning-input')?.focus({ preventScroll: true });
                  }
                }}
                disabled={status !== 'idle' || showSaveModal}
                tabIndex={status !== 'idle' || showSaveModal ? -1 : 0}
                autoFocus
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck="false"
                className="flex-1 bg-[var(--surface)] dark:bg-[#111214] border border-[var(--strong-border)] dark:border-white/15 rounded-lg px-3.5 py-2.5 text-center sm:text-left text-[15px] sm:text-[16px] font-medium text-[var(--foreground)] placeholder:text-[var(--foreground)]/40 focus:outline-none focus:border-[var(--heading-color)] dark:focus:border-[var(--heading-color)] transition-colors"
              />
              {!effectiveSkipEnglish && (
                <input
                  id="meaning-input"
                  type="text"
                  inputMode="text"
                  enterKeyHint="send"
                  placeholder={tLocal('English Meaning')}
                  value={meaningInput}
                  onChange={(e) => {
                    if (status !== 'idle' || showSaveModal) return;
                    setMeaningInput(e.target.value);
                  }}
                  disabled={status !== 'idle' || showSaveModal}
                  tabIndex={status !== 'idle' || showSaveModal ? -1 : 0}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck="false"
                  className="flex-1 bg-[var(--surface)] dark:bg-[#111214] border border-[var(--strong-border)] dark:border-white/15 rounded-lg px-3.5 py-2.5 text-center sm:text-left text-[15px] sm:text-[16px] font-medium text-[var(--foreground)] placeholder:text-[var(--foreground)]/40 focus:outline-none focus:border-[var(--heading-color)] dark:focus:border-[var(--heading-color)] transition-colors"
                />
              )}
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-nowrap sm:items-center sm:justify-between gap-2 w-full">
              <button
                type="submit"
                disabled={isGrading}
                onPointerDown={() => {
                  submitButtonClickedRef.current = true;
                }}
                className={`w-full sm:flex-1 min-h-[42px] py-2 px-3 sm:px-4 rounded-lg border border-[var(--strong-border)] dark:border-white/20 bg-[var(--surface)] dark:bg-[#2b2d31] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] transition-all text-xs uppercase tracking-[0.16em] font-bold cursor-pointer ${isGrading ? 'opacity-60 cursor-wait' : ''}`}
              >
                {isGrading ? tLocal('Checking...') : tLocal('Submit')}
              </button>
              <button
                type="button"
                disabled={isGrading}
                onClick={() => handleKanjiAwareSkip()}
                className={`w-full sm:w-auto min-h-[42px] py-2 px-3 sm:px-4 rounded-lg border border-[var(--strong-border)] dark:border-white/15 bg-transparent text-[var(--muted-text)] hover:text-[var(--foreground)] dark:hover:text-white hover:border-[var(--foreground)]/50 transition-all text-xs uppercase tracking-[0.16em] font-bold cursor-pointer ${isGrading ? 'opacity-60 cursor-wait' : ''}`}
              >
                {tLocal('Skip')}
              </button>
              <button
                type="button"
                onClick={() => setShowSaveModal(true)}
                className="w-full sm:w-auto min-h-[42px] py-2 px-3 rounded-lg border border-[var(--strong-border)] dark:border-white/15 text-[var(--muted-text)] hover:text-[var(--foreground)] dark:hover:text-white transition-all text-xs sm:text-[11px] uppercase tracking-[0.14em] font-semibold cursor-pointer"
              >
                {tLocal('Save')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setValidationError('');
                  requestQuit();
                }}
                className="w-full sm:w-auto min-h-[42px] py-2 px-3 rounded-lg border border-[var(--strong-border)] dark:border-white/15 text-[var(--muted-text)] hover:bg-red-500 hover:text-white hover:border-red-500 transition-all text-xs sm:text-[11px] uppercase tracking-[0.14em] font-semibold cursor-pointer"
              >
                {tLocal('Quit')}
              </button>
            </div>
            <p className="hidden sm:block text-center text-[11px] uppercase tracking-widest text-[var(--muted-text)]/80 mt-2.5">
              <kbd className="px-1.5 py-0.5 border border-[var(--strong-border)] dark:border-white/20 rounded mx-1 font-mono">Enter</kbd>
              {tLocal('Submit')} &nbsp;•&nbsp;
              <kbd className="px-1.5 py-0.5 border border-[var(--strong-border)] dark:border-white/20 rounded mx-1 font-mono">&rarr;</kbd>
              {tLocal('Skip')}
            </p>
          </form>
        </KanjiQuizFeed>
      ) : (
        <>
          <div className="h-6 sm:h-8 mb-2 sm:mb-4 flex items-center justify-center text-xs sm:text-sm uppercase tracking-[0.2em] font-bold">
            {status === 'correct' && <span className="text-green-400 animate-fade-in">{tLocal('Correct')}</span>}
            {status === 'partial' && <span className="text-yellow-400 animate-fade-in">{tLocal('Partial')}</span>}
            {status === 'incorrect' && <span className="text-red-400 animate-fade-in">{tLocal('Incorrect')}</span>}
          </div>

          <div className="flex flex-col items-center justify-center w-full mb-8 sm:mb-10 min-h-[84px] sm:min-h-[150px]">
        {!isChoiceCategory && status !== 'idle' ? (
          <>
            <div
              role="button"
              tabIndex={0}
              onClick={() => setIsMobileCardFlipped((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === ' ') {
                  e.preventDefault();
                  setIsMobileCardFlipped((prev) => !prev);
                }
              }}
              aria-label={isMobileCardFlipped ? tLocal('Show prompt front') : tLocal('Flip card for meaning and nuances')}
              className="w-full max-w-lg rounded-2xl border border-[var(--strong-border)] bg-[var(--card-bg)] dark:bg-[#262626] p-4 sm:p-6 flex flex-col items-center justify-center text-center cursor-pointer active:scale-[0.99] transition-all min-h-[150px] sm:min-h-[200px]"
            >
              {!isMobileCardFlipped ? (
                <div className="flex flex-col items-center gap-2">
                  <FlashcardPrompt
                    currentCard={currentCard}
                    displayCategory={displayCategory}
                    status={status}
                    effectiveShowFurigana={effectiveShowFurigana}
                    resolveAudioUrl={resolveAudioUrl}
                    tLocal={tLocal}
                  />
                  <span className="text-[11px] uppercase tracking-[0.18em] text-[var(--muted-text)] mt-1">
                    {tLocal('Tap card to flip for meaning & nuances')}
                  </span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2.5 sm:gap-3.5 w-full animate-fade-in">
                  <div className="flex flex-wrap justify-center gap-5 sm:gap-12 w-full">
                    <div className="flex flex-col items-center">
                      <span className="text-[11px] sm:text-xs uppercase tracking-[0.18em] text-[var(--muted-text)]">
                        {tLocal('Reading')}
                      </span>
                      <span className="text-lg sm:text-xl font-medium text-[var(--foreground)]">
                        {getDisplayReading(currentCard)}
                      </span>
                      {showRomaji && getDisplayReading(currentCard) && (
                        <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--muted-text)]">
                          {toRomaji(getDisplayReading(currentCard))}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="text-[11px] sm:text-xs uppercase tracking-[0.18em] text-[var(--muted-text)]">
                        {tLocal('Meaning')}
                      </span>
                      <span className="text-base sm:text-xl font-medium text-[var(--foreground)] max-w-[240px] sm:max-w-[300px]">
                        {getDisplayMeaning(currentCard)}
                      </span>
                    </div>
                  </div>

                  {currentCardSenses.length > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowSensesModal(true);
                      }}
                      className="text-xs sm:text-sm font-semibold uppercase tracking-[0.15em] px-3 sm:px-4 py-1.5 rounded-full border border-[var(--strong-border)] dark:border-white/20 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] transition-all flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{tLocal('View Nuances & Senses')}</span>
                      <span className="hidden sm:inline font-mono text-xs opacity-80">[E]</span>
                    </button>
                  )}

                  {displayExample && (
                    <div className="flex flex-col items-center text-center border-t border-[var(--strong-border)]/60 pt-2 sm:pt-3 w-full">
                      <span className="text-sm sm:text-base text-sakura-dark dark:text-white/90 leading-relaxed">
                        {renderVocabText(displayExample.ja, effectiveShowFurigana)}
                      </span>
                      {showRomaji && displayExample.ro && (
                        <span className="text-xs sm:text-sm italic text-[var(--muted-text)] mt-0.5">
                          {safeRenderWithUnderline(displayExample.ro)}
                        </span>
                      )}
                      <span className="text-xs sm:text-sm text-[var(--muted-text)] mt-0.5">
                        {safeRenderWithUnderline(displayExample.en)}
                      </span>
                    </div>
                  )}

                  <span className="text-[10px] uppercase tracking-[0.18em] text-[var(--muted-text)]/70">
                    {tLocal('Tap card to flip back')}
                  </span>
                </div>
              )}
            </div>
          </>
        ) : (
          <FlashcardPrompt
            currentCard={currentCard}
            displayCategory={displayCategory}
            status={status}
            effectiveShowFurigana={effectiveShowFurigana}
            resolveAudioUrl={resolveAudioUrl}
            tLocal={tLocal}
          />
        )}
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
          navigateBack={requestQuit}
          tLocal={tLocal}
        />
      ) : (
        <form
          onSubmit={(e) => {
            if (status !== 'idle') {
              e.preventDefault();
              handleNextAndKeepKeyboard();
              return;
            }
            const viaSubmitButton = submitButtonClickedRef.current;
            submitButtonClickedRef.current = false;

            if (!viaSubmitButton && !effectiveSkipEnglish && document.activeElement?.id === 'reading-input') {
              e.preventDefault();
              document.getElementById('meaning-input')?.focus({ preventScroll: true });
              return;
            }

            const didSubmit = handleSubmit(e);
            if (didSubmit && document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
          }}
          className="w-full max-w-sm flex flex-col relative"
        >
          {validationError && (
            <div className="absolute -top-6 sm:-top-7 left-0 right-0 text-center text-red-400 text-xs tracking-widest uppercase animate-fade-in">
              {validationError}
            </div>
          )}

          <div className="flex flex-col mb-3 sm:mb-8">
            <input
              ref={readingInputRef}
              id="reading-input"
              type="text"
              inputMode="text"
              enterKeyHint={status === 'idle' ? (effectiveSkipEnglish ? 'send' : 'next') : 'next'}
              placeholder={tLocal('Reading (Romaji / Kana)')}
              value={readingInput}
              onChange={(e) => {
                if (status !== 'idle' || showSaveModal) return;
                setReadingInput(wanakana.toKana(e.target.value.toLowerCase(), { IMEMode: true }));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && status === 'idle' && !effectiveSkipEnglish) {
                  e.preventDefault();
                  document.getElementById('meaning-input')?.focus({ preventScroll: true });
                }
              }}
              disabled={status !== 'idle' || showSaveModal}
              tabIndex={status !== 'idle' || showSaveModal ? -1 : 0}
              autoFocus
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck="false"
              className={`w-full bg-transparent border-b border-[var(--strong-border)] dark:border-white/25 py-2 sm:py-3 text-center text-[17px] sm:text-[21px] font-medium text-[var(--foreground)] placeholder:text-[var(--foreground)]/35 focus:outline-none focus:border-[var(--foreground)] transition-colors ${status !== 'idle' || showSaveModal ? 'opacity-50 pointer-events-none select-none' : ''}`}
            />
          </div>

          {!effectiveSkipEnglish && (
            <div className="flex flex-col mb-4 sm:mb-10">
              <input
                id="meaning-input"
                type="text"
                inputMode="text"
                enterKeyHint={status === 'idle' ? 'send' : 'next'}
                placeholder={tLocal('English Meaning')}
                value={meaningInput}
                onChange={(e) => {
                  if (status !== 'idle' || showSaveModal) return;
                  setMeaningInput(e.target.value);
                }}
                disabled={status !== 'idle' || showSaveModal}
                tabIndex={status !== 'idle' || showSaveModal ? -1 : 0}
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck="false"
                className={`w-full bg-transparent border-b border-[var(--strong-border)] dark:border-white/25 py-2 sm:py-3 text-center text-[17px] sm:text-[21px] font-medium text-[var(--foreground)] placeholder:text-[var(--foreground)]/35 focus:outline-none focus:border-[var(--foreground)] transition-colors ${status !== 'idle' || showSaveModal ? 'opacity-50 pointer-events-none select-none' : ''}`}
              />
            </div>
          )}

          <div className="flex justify-center w-full">
            {status === 'idle' ? (
              <div className="flex flex-col gap-2.5 sm:gap-4 w-full">
                <p className="hidden sm:block text-center text-[13px] uppercase tracking-widest text-[var(--foreground)] font-bold mb-0 mt-3">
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
                <div className="flex gap-3 sm:gap-6 w-full">
                  <button
                    type="submit"
                    disabled={isGrading}
                    onPointerDown={() => {
                      submitButtonClickedRef.current = true;
                    }}
                    className={`flex-1 py-2.5 sm:py-3 border border-[var(--strong-border)] dark:border-white/25 rounded-full text-[13px] sm:text-[15px] uppercase tracking-[0.2em] bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] transition-all font-bold shadow-sm dark:shadow-none ${isGrading ? 'opacity-60 cursor-wait' : ''}`}
                  >
                    {isGrading ? tLocal('Checking...') : tLocal('Submit')}
                  </button>
                  <button
                    type="button"
                    disabled={isGrading}
                    onClick={() => {
                      handleSkip();
                      if (document.activeElement instanceof HTMLElement) {
                        document.activeElement.blur();
                      }
                    }}
                    className={`flex-1 py-2.5 sm:py-3 border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] rounded-full text-[13px] sm:text-[15px] uppercase tracking-[0.2em] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] transition-all text-[var(--foreground)] dark:text-white font-bold ${isGrading ? 'opacity-60 cursor-wait' : ''}`}
                  >
                    {tLocal('Skip')}
                  </button>
                </div>
                <div className="flex gap-3 sm:gap-4 w-full">
                  <button
                    type="button"
                    onClick={() => {
                      setValidationError('');
                      requestQuit();
                    }}
                    className="flex-1 py-2.5 sm:py-3 border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] rounded-full text-[13px] sm:text-[15px] uppercase tracking-[0.2em] hover:bg-red-500 hover:text-white hover:border-red-500 transition-all text-[var(--foreground)] dark:text-white font-bold"
                  >
                    {tLocal('Quit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSaveModal(true)}
                    className="flex-1 py-2.5 sm:py-3 border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] rounded-full text-[13px] sm:text-[15px] uppercase tracking-[0.2em] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] transition-all text-[var(--foreground)] dark:text-white font-bold"
                  >
                    {tLocal('Save')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3.5 w-full">
                <p className="hidden sm:block text-center text-[13px] uppercase tracking-widest text-[var(--foreground)] font-bold mb-0">
                  <kbd className="px-2 py-0.5 border border-[var(--strong-border)] dark:border-white/25 rounded mx-1 bg-sakura/10 dark:bg-transparent font-mono font-bold text-[var(--foreground)]">Enter</kbd>{' '}
                  {tLocal('Next')}
                </p>
                <button
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleNextAndKeepKeyboard}
                  className="w-full py-3 sm:py-4 border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white rounded-full text-[14px] sm:text-[15px] uppercase tracking-[0.2em] hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] transition-all font-bold shadow-sm dark:shadow-none"
                >
                  {currentIndex + 1 >= queue.length ? tLocal('Finish') : tLocal('Next')}
                </button>
              </div>
            )}
          </div>
        </form>
      )}

      {isChoiceCategory && (
        <div className="w-full flex justify-center">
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
      )}
        </>
      )}
    </div>
  );
}
