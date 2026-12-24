import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '../../auth/frontend/supabaseClient';
import PracticeRepository from '../repositories/PracticeRepository';
import { validateField } from '../utils/validationUtils';
import { prefetchCategory } from '../utils/prefetchCategory';
import { SETTINGS_KEYS, getSetting } from '../../profile/utils/settingsUtils';
import {
  advancePracticeBatch,
  buildSaveKey,
  fetchCardsByIds,
  fetchKanjiWindow,
  fetchPracticeMeta,
  fetchSrsDueCards,
  getDbVocabType,
  gradePracticeAnswer,
  revealPracticeCard,
  startOrResumePracticeSession,
  submitKanjiBatch,
  switchPracticeBatch,
} from '../services/deckCacheService';
import { decodeAnswerBlob, decodeKanjiAnswerBlob } from '../utils/kanjiObfuscator';
import {
  getGuestDueSrsItems,
  recordGuestCardResult,
  recordGuestSessionComplete,
  recordGuestSrsAttempt,
} from '../../guest/guestStore';
import { persistQuizCompletion } from '../services/quizCompletionService';
import {
  buildNormalizedSessionDeck,
  parseInitialQuizParam,
  reshuffleCard,
} from '../utils/quizDeckBuilder';
import { useQuizNavigation } from './useQuizNavigation';
import { useQuizPersistence } from './useQuizPersistence';

function resolvePracticeApiQuery(category, typeId) {
  const apiCategory = category === 'random' ? 'all' : category;
  const dbType = typeId ? getDbVocabType(typeId) : null;
  let apiSubType = null;
  if (category === 'vocabulary' || category === 'grammar') {
    apiSubType = typeId === 'random' ? null : dbType;
  } else if (category === 'listening') {
    apiSubType = typeId || 'random';
  }
  return { apiCategory, apiSubType };
}

const INITIAL_FETCH_BATCH_SIZE = 30;
const ROLLING_REFILL_BATCH_SIZE = 30;

function normalizePracticeLevelKey(level) {
  const rawLvl = String(level || '').trim();
  const upper = rawLvl.toUpperCase();
  if (upper in { N1: 1, N2: 1, N3: 1, N4: 1, N5: 1 }) return upper;
  const low = rawLvl.toLowerCase();
  if (low === 'hiragana') return 'Hiragana';
  if (low === 'katakana') return 'Katakana';
  if (low === 'global') return 'Global';
  return 'Random';
}

function resolveMetaCount(meta, category, selectedLevel, typeId) {
  if (!meta || !selectedLevel || selectedLevel === 'SRS') return null;
  const { apiCategory, apiSubType } = resolvePracticeApiQuery(category, typeId);
  const normLevel = normalizePracticeLevelKey(selectedLevel);
  if (apiSubType && !['random', 'all'].includes(String(apiSubType).toLowerCase())) {
    const val = meta?.sub_type_counts?.[`${apiCategory}_${normLevel}_${String(apiSubType).toLowerCase()}`];
    return typeof val === 'number' ? val : null;
  }
  const val = meta?.full_counts?.[`${apiCategory}_${normLevel}`];
  return typeof val === 'number' ? val : null;
}

function buildPracticeModeKey(category, level, typeId) {
  if (!level || level === 'SRS') return null;
  const { apiCategory, apiSubType } = resolvePracticeApiQuery(category, typeId);
  const lvl = normalizePracticeLevelKey(level);
  if (apiSubType && !['random', 'all'].includes(String(apiSubType).toLowerCase())) {
    return `practice:${apiCategory}:${lvl}:${String(apiSubType).toLowerCase()}`;
  }
  return `practice:${apiCategory}:${lvl}`;
}

export const useQuizEngine = (category) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawReturnTo = searchParams?.get('returnTo');
  const returnTo = rawReturnTo && /^\/jlpt\/n[1-5]$/i.test(rawReturnTo) ? rawReturnTo.toLowerCase() : null;
  const initialEntryState = searchParams?.get('state') || parseInitialQuizParam('state', 'select_level');
  const initialEntryLevel = searchParams?.get('level') || parseInitialQuizParam('level', null);
  const initialEntryVocabType = searchParams?.get('vocabType') || parseInitialQuizParam('vocabType', null);

  const [appState, setAppState] = useState(initialEntryState);
  const [level, setLevel] = useState(initialEntryLevel);
  const [vocabType, setVocabType] = useState(initialEntryVocabType);
  const [isLoading, setIsLoading] = useState(false);
  const [totalDbCount, setTotalDbCount] = useState(null);
  const [isGuest, setIsGuest] = useState(true);
  const [practiceModeKey, setPracticeModeKey] = useState(() =>
    buildPracticeModeKey(category, initialEntryLevel, initialEntryVocabType)
  );

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) setIsGuest(!data?.session?.user);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setIsGuest(!session?.user);
    });
    return () => {
      active = false;
      listener?.subscription?.unsubscribe();
    };
  }, []);

  const [deckData, setDeckData] = useState([]);
  const [cardAmount, setCardAmount] = useState(20);

  const [queue, setQueue] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [readingInput, setReadingInput] = useState('');
  const [meaningInput, setMeaningInput] = useState('');
  const [status, setStatus] = useState('idle');
  const [score, setScore] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const [currentStreak, setCurrentStreak] = useState(0);
  const [maxStreak, setMaxStreak] = useState(0);
  const [validationError, setValidationError] = useState('');
  const [isGrading, setIsGrading] = useState(false);
  const [isSavingXP, setIsSavingXP] = useState(false);
  const [xpSaved, setXpSaved] = useState(false);
  const [leveledUpTo, setLeveledUpTo] = useState(null);
  const [failedItems, setFailedItems] = useState([]);
  const [initialQueueLength, setInitialQueueLength] = useState(0);
  const [quizSessionId, setQuizSessionId] = useState(null);

  const sessionAttemptsRef = useRef(new Set());
  const srsSessionStats = useRef({});
  const isTransitioning = useRef(false);
  const gradingInFlightRef = useRef(false);
  const quizSessionIdRef = useRef(null);
  const quizSessionPromiseRef = useRef(null);
  const initialSetupLoadedRef = useRef(false);
  const loadDeckRef = useRef(null);
  const kanjiWindowCacheRef = useRef(new Map());
  const kanjiWindowInFlightRef = useRef(new Set());
  const kanjiBatchBufferRef = useRef([]);
  const pendingSyncPromisesRef = useRef(new Set());
  const targetQueueLengthRef = useRef(0);
  const batchStartIndexRef = useRef(0);
  const rollingAdvancePromiseRef = useRef(null);
  const queueRef = useRef(queue);
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  useEffect(() => {
    if (appState === 'playing' && initialQueueLength > 0 && targetQueueLengthRef.current === 0) {
      targetQueueLengthRef.current = initialQueueLength;
    }
  }, [appState, initialQueueLength]);

  const trackBackgroundSync = (promise) => {
    pendingSyncPromisesRef.current.add(promise);
    promise.finally(() => {
      pendingSyncPromisesRef.current.delete(promise);
    });
  };

  const isWindowBatchedCategory = category === 'kanji' || category === 'kana';

  const flushKanjiBatch = ({ keepalive = false } = {}) => {
    if (isGuest || !isWindowBatchedCategory || level === 'SRS') return;
    if (kanjiBatchBufferRef.current.length === 0) return;
    const activeMk = practiceModeKey || buildPracticeModeKey(category, level, vocabType);
    if (!activeMk) return;

    while (kanjiBatchBufferRef.current.length > 0) {
      const chunk = kanjiBatchBufferRef.current.splice(0, 3);
      const syncPromise = ensureQuizSessionId(initialQueueLength || queue.length)
        .then((activeSessionId) =>
          submitKanjiBatch(
            {
              session_id: activeSessionId,
              mode_key: activeMk,
              items: chunk,
            },
            { keepalive }
          )
        )
        .catch((err) => {
          console.warn('Kanji batch sync failed:', err?.message || err);
        });
      trackBackgroundSync(syncPromise);
    }
  };

  const prefetchKanjiWindow = (cardsSlice, modeKeyOverride = null) => {
    const activeMk = modeKeyOverride || practiceModeKey || buildPracticeModeKey(category, level, vocabType);
    if (!activeMk || !isWindowBatchedCategory || level === 'SRS' || isGuest) return;
    const neededIds = (cardsSlice || [])
      .map((c) => (c?.id != null ? String(c.id) : ''))
      .filter((id) => id && !kanjiWindowCacheRef.current.has(id) && !kanjiWindowInFlightRef.current.has(id))
      .slice(0, 3);
    if (neededIds.length === 0) return;

    neededIds.forEach((id) => kanjiWindowInFlightRef.current.add(id));
    fetchKanjiWindow({ modeKey: activeMk, itemIds: neededIds })
      .then((answers) => {
        Object.entries(answers || {}).forEach(([id, blob]) => {
          kanjiWindowCacheRef.current.set(String(id), blob);
        });
      })
      .catch((err) => {
        console.warn('Kanji window prefetch failed:', err?.message || err);
      })
      .finally(() => {
        neededIds.forEach((id) => kanjiWindowInFlightRef.current.delete(id));
      });
  };

  useEffect(() => {
    quizSessionIdRef.current = quizSessionId;
  }, [quizSessionId]);

  const ensureQuizSessionId = async (amountOverride = 10, { forceNew = false } = {}) => {
    if (!forceNew && quizSessionIdRef.current) return String(quizSessionIdRef.current);
    if (!forceNew && quizSessionPromiseRef.current) return quizSessionPromiseRef.current;

    const sessionCategory = level === 'SRS' ? 'srs' : (category || 'random');
    const safeAmount = Math.max(1, Math.min(100, Number(amountOverride) || 10));
    const pending = (async () => {
      const { data: sid, error } = await PracticeRepository.startQuizSession(safeAmount, sessionCategory);
      if (error || !sid) {
        throw error || new Error('Could not initialize quiz session.');
      }
      quizSessionIdRef.current = sid;
      setQuizSessionId(sid);
      return String(sid);
    })();
    quizSessionPromiseRef.current = pending;
    try {
      return await pending;
    } finally {
      if (quizSessionPromiseRef.current === pending) {
        quizSessionPromiseRef.current = null;
      }
    }
  };

  // Auto-load deck when landing directly on ?state=setup&level=N4 (e.g. from /jlpt/n4)
  useEffect(() => {
    if (initialSetupLoadedRef.current) return;
    if (appState === 'setup' && level && totalDbCount === null && deckData.length === 0 && !isLoading) {
      initialSetupLoadedRef.current = true;
      loadDeckRef.current?.(level, vocabType);
    }
  }, [appState, level, vocabType, totalDbCount, deckData.length, isLoading]);

  // Prefetch category shards when browsing setup screens
  useEffect(() => {
    if ((appState === 'select_level' || appState === 'select_vocab_type') && category) {
      prefetchCategory(category);
    }
  }, [appState, category]);

  // Fetch authoritative pool count via /api/practice/meta when totalDbCount is not yet set
  useEffect(() => {
    if (appState !== 'setup' && appState !== 'select_amount') return;
    if (typeof totalDbCount === 'number' && totalDbCount > 0) return;

    const fetchExactCount = async () => {
      if (!level || level === 'SRS') return;
      try {
        const { apiCategory, apiSubType } = resolvePracticeApiQuery(category, vocabType);
        const meta = await fetchPracticeMeta({
          category: apiCategory,
          level,
          subType: apiSubType,
        });
        const fullCount = meta?.full_count ?? meta?.count;
        if (typeof fullCount === 'number') {
          setTotalDbCount(fullCount);
          return;
        }
      } catch (e) {
        console.warn('Practice meta count fetch failed', e);
      }
      if (deckData.length > 0) {
        setTotalDbCount(deckData.length);
      }
    };

    fetchExactCount();
  }, [category, level, vocabType, appState, deckData.length, totalDbCount]);

  const loadSrsDeck = async (selectedLevel, typeId) => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    let hydratedCards = [];
    if (!user) {
      const dueLocal = getGuestDueSrsItems(category === 'random' ? null : category, 100);
      if (dueLocal.length > 0) {
        hydratedCards = await fetchCardsByIds(
          dueLocal.map((r) => ({ item_id: r.item_id, category: r.category }))
        );
      }
    } else {
      hydratedCards = await fetchSrsDueCards(category === 'random' ? null : category);
    }
    if (!hydratedCards || hydratedCards.length === 0) {
      const fallback = parseInitialQuizParam('fallback', null);
      if (fallback) {
        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', `?state=setup&level=${fallback}`);
        }
        setTimeout(() => loadDeck(fallback, typeId), 50);
        return undefined;
      }
      setAppState('srs_empty');
      setLevel(null);
      return null;
    }

    return hydratedCards;
  };

  const persistence = useQuizPersistence({
    category,
    level,
    vocabType,
    appState,
    setAppState,
    setLevel,
    setVocabType,
    deckData,
    setDeckData,
    isLoading,
    queue,
    setQueue,
    currentIndex,
    setCurrentIndex,
    score,
    setScore,
    status,
    setStatus,
    quizSessionId,
    setQuizSessionId,
    practiceModeKey,
    setPracticeModeKey,
    initialQueueLength,
    setInitialQueueLength,
    totalDbCount,
    setFailedItems,
    setReadingInput,
    setMeaningInput,
    loadDeck: (...args) => loadDeck(...args),
  });

  const loadDeck = async (selectedLevel, typeId = null) => {
    const resolvedLevel = selectedLevel || level;
    if (!resolvedLevel) {
      console.error('Quiz Engine Terminal Log: Level is not selected properly.');
      setAppState('select_level');
      return;
    }

    setLevel(resolvedLevel);
    if (category === 'vocabulary' || category === 'grammar' || category === 'listening') {
      setVocabType(typeId);
    }

    const saveKey = buildSaveKey(category, resolvedLevel, typeId);
    const localSaves = JSON.parse(localStorage.getItem('otakufy_saves') || '{}');
    persistence.setSaves(localSaves[saveKey] || [null, null]);

    if (resolvedLevel === 'SRS') {
      setIsLoading(true);
      try {
        const srsRows = await loadSrsDeck(resolvedLevel, typeId);
        if (!srsRows) return;
        const combinedData = srsRows.map((d) => ({ ...d, _source: d._source || (category === 'random' ? d._source : category) }));
        setTotalDbCount(combinedData.length);
        setPracticeModeKey(null);
        if (combinedData.length === 0) {
          setAppState('deck_empty');
          setLevel(null);
          if (category === 'vocabulary' || category === 'grammar' || category === 'listening') {
            setVocabType(null);
          }
          return;
        }
        setDeckData(combinedData);
        setCardAmount(Math.min(20, combinedData.length));
        setAppState('setup');
      } catch (err) {
        console.error('Failed to load SRS deck:', err);
        setAppState('db_error');
        setLevel(null);
        if (category === 'vocabulary' || category === 'grammar' || category === 'listening') {
          setVocabType(null);
        }
      } finally {
        setIsLoading(false);
      }
      return;
    }

    // Non-SRS: open QuizSetup immediately using cached /api/practice/meta count (no blocking 100-card fetch)
    setDeckData([]);
    setTotalDbCount(null);
    setValidationError('');
    setPracticeModeKey(buildPracticeModeKey(category, resolvedLevel, typeId));
    setIsLoading(true);
    try {
      const { apiCategory, apiSubType } = resolvePracticeApiQuery(category, typeId);
      const metaSummary = await fetchPracticeMeta().catch(() => null);
      let fullCount = resolveMetaCount(metaSummary, category, resolvedLevel, typeId);
      if (typeof fullCount !== 'number') {
        const filtered = await fetchPracticeMeta({
          category: apiCategory,
          level: resolvedLevel,
          subType: apiSubType,
        });
        fullCount = filtered?.full_count ?? filtered?.count;
      }
      if (typeof fullCount !== 'number') {
        throw new Error('Could not resolve deck size.');
      }
      if (fullCount === 0) {
        setAppState('deck_empty');
        setLevel(null);
        if (category === 'vocabulary' || category === 'grammar' || category === 'listening') {
          setVocabType(null);
        }
        return;
      }
      setTotalDbCount(fullCount);
      setCardAmount(Math.min(20, fullCount));
      setAppState('setup');
    } catch (err) {
      console.error('Failed to load deck metadata:', err);
      setAppState('db_error');
      setLevel(null);
      if (category === 'vocabulary' || category === 'grammar' || category === 'listening') {
        setVocabType(null);
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadDeckRef.current = loadDeck;
  });

  const loadLevelData = (lvl) => loadDeck(lvl);
  const loadVocabData = (lvl, type) => loadDeck(lvl, type);

  const startNewSession = async (overrideAmount = null) => {
    const amount = overrideAmount !== null ? parseInt(overrideAmount, 10) : parseInt(cardAmount, 10);
    const maxPossible = level !== 'SRS'
      ? Math.max(deckData.length, Number(totalDbCount) || 0)
      : deckData.length;
    const minRequired = Math.min(1, maxPossible);
    if (isNaN(amount) || amount < minRequired) {
      setValidationError(`Minimum card amount should be ${minRequired}.`);
      return;
    }

    const effectiveAmount = Math.min(amount, maxPossible);
    let activeDeck = deckData;
    let activeModeKey = practiceModeKey;

    if (level !== 'SRS' && activeDeck.length === 0) {
      setIsLoading(true);
      setValidationError('');
      try {
        const { apiCategory, apiSubType } = resolvePracticeApiQuery(category, vocabType);
        const fetchAmount = Math.min(effectiveAmount, INITIAL_FETCH_BATCH_SIZE);
        const sessionRes = await startOrResumePracticeSession({
          category: apiCategory,
          level,
          subType: apiSubType,
          amount: fetchAmount,
        });
        let rows = Array.isArray(sessionRes?.cards) ? sessionRes.cards : [];
        if (category === 'vocabulary' && vocabType === 'random') {
          const allowed = new Set(['kanji_reading', 'kanji_writing', 'paraphrase', 'usage']);
          rows = rows.filter((row) => allowed.has(row.question_type));
        } else if (category === 'grammar' && vocabType === 'random') {
          const allowed = new Set(['fill_in_the_blank', 'scramble']);
          rows = rows.filter((row) => allowed.has(row.question_type));
        }
        activeDeck = rows.map((d) => ({ ...d, _source: d._source || (category === 'random' ? d._source : category) }));
        if (activeDeck.length === 0) {
          setAppState('deck_empty');
          return;
        }
        setDeckData(activeDeck);
        setTotalDbCount(sessionRes?.full_total_in_pool ?? sessionRes?.total_in_pool ?? totalDbCount ?? activeDeck.length);
        activeModeKey = sessionRes?.mode_key || activeModeKey;
        setPracticeModeKey(activeModeKey);
      } catch (err) {
        console.error('Failed to start session:', err);
        setValidationError(err?.message || 'Could not load questions. Please try again.');
        return;
      } finally {
        setIsLoading(false);
      }
    }

    const initialBatchAmount = Math.min(effectiveAmount, activeDeck.length);
    const { sessionDeck } = buildNormalizedSessionDeck(activeDeck, category, initialBatchAmount);
    const targetSessionLength = effectiveAmount > activeDeck.length ? effectiveAmount : sessionDeck.length;
    targetQueueLengthRef.current = targetSessionLength;
    batchStartIndexRef.current = 0;
    rollingAdvancePromiseRef.current = null;
    setQueue(sessionDeck);
    setInitialQueueLength(targetSessionLength);
    sessionAttemptsRef.current = new Set();
    srsSessionStats.current = {};
    setCurrentIndex(0);
    setScore(0);
    setFailedItems([]);
    setCorrectCount(0);
    setCurrentStreak(0);
    setMaxStreak(0);
    setStatus('idle');
    setReadingInput('');
    setMeaningInput('');
    setValidationError('');
    setXpSaved(false);
    setLeveledUpTo(null);
    isTransitioning.current = false;
    quizSessionIdRef.current = null;
    quizSessionPromiseRef.current = null;
    setQuizSessionId(null);
    setAppState('playing');

    if (!isGuest) {
      ensureQuizSessionId(targetSessionLength, { forceNew: true }).catch((e) => {
        console.error('Failed to generate secure session token', e);
      });
      if (isWindowBatchedCategory && level !== 'SRS') {
        kanjiWindowCacheRef.current.clear();
        kanjiWindowInFlightRef.current.clear();
        kanjiBatchBufferRef.current = [];
        pendingSyncPromisesRef.current.clear();
        prefetchKanjiWindow(sessionDeck.slice(0, 3), activeModeKey);
      }
    }
  };

  const applyServerRevealToCurrentCard = (reveal) => {
    if (!reveal || typeof reveal !== 'object') return;
    setQueue((prev) =>
      prev.map((item, idx) => (idx === currentIndex ? { ...item, ...reveal } : item))
    );
  };

  const updateSrsStats = (isCorrect, currentItem, serverPassed = undefined) => {
    if (level !== 'SRS') {
      return isCorrect;
    }
    const itemId = currentItem.parent_id || currentItem.id;
    const stats = srsSessionStats.current[itemId] || { attempts: 0, correct: 0, points: 0 };
    stats.attempts += 1;
    if (isCorrect) {
      stats.correct += 1;
      stats.points += 1;
    } else {
      stats.points = Math.max(0, stats.points - 1);
    }
    srsSessionStats.current[itemId] = stats;
    return typeof serverPassed === 'boolean'
      ? serverPassed
      : (stats.attempts === 1 && isCorrect) || stats.points >= 4;
  };

  const applyOutcomeState = (card, outcome, serverPassed = undefined, useServerOutcome = false) => {
    if (outcome === 'correct') {
      const passed = updateSrsStats(true, card, useServerOutcome ? serverPassed : undefined);
      setStatus('correct');
      setScore((prev) => prev + 1);
      setCorrectCount((prev) => prev + 1);
      setCurrentStreak((prev) => {
        const next = prev + 1;
        setMaxStreak((m) => Math.max(m, next));
        return next;
      });
      if (!passed) setQueue((prev) => [...prev, reshuffleCard(card)]);
      return;
    }

    updateSrsStats(false, card, useServerOutcome ? false : undefined);
    setStatus(outcome);
    setCurrentStreak(0);
    setFailedItems((prev) => (prev.find((item) => item.id === card.id) ? prev : [...prev, card]));
    setQueue((prev) => [...prev, reshuffleCard(card)]);
  };

  const decodeGuestReveal = (card) => {
    if (!card) return {};
    if (card._source === 'comprehension' && card._parent_ab && card.parent_id && card._sub_key) {
      const parentDecoded = decodeAnswerBlob(String(card.parent_id), card._parent_ab);
      const ans = parentDecoded?.answers?.[card._sub_key];
      return ans !== undefined ? { answer: ans } : {};
    }
    if (card._ab && card.id != null) {
      return decodeAnswerBlob(String(card.id), card._ab) || {};
    }
    return {};
  };

  const applyGuestLocalOutcome = (card, outcome, isReveal = false) => {
    const isCorrect = outcome === 'correct' && !isReveal;
    const itemId = String(card.id);
    const isFirstAttempt = !sessionAttemptsRef.current.has(itemId);
    sessionAttemptsRef.current.add(itemId);
    const nextStreak = isCorrect ? currentStreak + 1 : 0;

    let passedSrs = isCorrect;
    if (level === 'SRS') {
      const srsRes = recordGuestSrsAttempt(
        card._source || category,
        String(card.parent_id || card.id),
        isCorrect,
        isReveal
      );
      passedSrs = Boolean(srsRes?.passed_srs);
    }

    if (isFirstAttempt) {
      const gRes = recordGuestCardResult({
        category: card._source || category,
        jlptLevel: card.jlpt_level || (level && level !== 'SRS' ? level : 'N5'),
        isCorrect,
        currentStreak: nextStreak,
        awardXp: true,
        card,
      });
      if (gRes?.earnedXp > 0) {
        setScore((prev) => prev + gRes.earnedXp);
      }
      if (gRes?.leveledUpTo) {
        setLeveledUpTo(gRes.leveledUpTo);
      }
    }

    if (isCorrect) {
      setStatus('correct');
      setCorrectCount((prev) => prev + 1);
      setCurrentStreak((prev) => {
        const next = prev + 1;
        setMaxStreak((m) => Math.max(m, next));
        return next;
      });
      if (!passedSrs) setQueue((prev) => [...prev, reshuffleCard(card)]);
    } else {
      setStatus(outcome);
      setCurrentStreak(0);
      setFailedItems((prev) => (prev.find((item) => item.id === card.id) ? prev : [...prev, card]));
      setQueue((prev) => [...prev, reshuffleCard(card)]);
    }
  };

  const handleVocabAnswer = async (selectedOption) => {
    if (status !== 'idle' || gradingInFlightRef.current) return;
    setReadingInput(selectedOption);
    const currentCard = queue[currentIndex];
    if (!currentCard) return;

    if (isGuest) {
      const reveal = decodeGuestReveal(currentCard);
      const updatedCard = { ...currentCard, ...reveal };
      applyServerRevealToCurrentCard(reveal);
      const expected = updatedCard.answer;
      const isOk = expected !== undefined && expected !== null && String(selectedOption) === String(expected);
      applyGuestLocalOutcome(updatedCard, isOk ? 'correct' : 'incorrect', false);
      return;
    }

    gradingInFlightRef.current = true;
    setIsGrading(true);
    try {
      const itemId = currentCard.id;
      const activeSessionId = await ensureQuizSessionId(initialQueueLength || queue.length);
      const res = await gradePracticeAnswer({
        session_id: activeSessionId,
        mode_key: level === 'SRS' ? null : practiceModeKey,
        item_id: String(itemId),
        category: currentCard._source || category,
        selected_option: selectedOption,
        is_srs_mode: level === 'SRS',
      });
      const updatedCard = res?.reveal ? { ...currentCard, ...res.reveal } : currentCard;
      applyServerRevealToCurrentCard(res?.reveal);
      applyOutcomeState(updatedCard, res?.outcome || 'incorrect', res?.passed_srs, true);
    } catch (err) {
      setValidationError(err?.message || 'Could not grade answer.');
    } finally {
      gradingInFlightRef.current = false;
      setIsGrading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (status !== 'idle' || gradingInFlightRef.current) return false;
    setValidationError('');

    const skipEnglish = category === 'kana' ? true : getSetting(SETTINGS_KEYS.SKIP_ENGLISH_MEANING, false);
    const isReadingFilled = readingInput.trim().length > 0;
    const isMeaningFilled = meaningInput.trim().length > 0;

    if ((!isReadingFilled && !isMeaningFilled) || (skipEnglish && !isReadingFilled)) {
      handleSkip();
      return true;
    }

    const currentCard = queue[currentIndex];
    if (!currentCard) return false;

    if (isGuest) {
      const reveal = decodeGuestReveal(currentCard);
      const updatedCard = { ...currentCard, ...reveal };
      applyServerRevealToCurrentCard(reveal);
      const isReadingCorrect = isReadingFilled
        ? validateField(readingInput, updatedCard.reading, true)
        : false;
      const isMeaningCorrect = isMeaningFilled
        ? validateField(meaningInput, updatedCard.meaning, false)
        : false;
      const isCardCorrect =
        skipEnglish && !isMeaningFilled ? isReadingCorrect : isReadingCorrect && isMeaningCorrect;

      const outcome = isCardCorrect
        ? 'correct'
        : isReadingCorrect || isMeaningCorrect
          ? 'partial'
          : 'incorrect';
      applyGuestLocalOutcome(updatedCard, outcome, false);
      return true;
    }

    if (isWindowBatchedCategory && level !== 'SRS') {
      const cachedBlob = kanjiWindowCacheRef.current.get(String(currentCard.id));
      const decoded = cachedBlob ? decodeKanjiAnswerBlob(String(currentCard.id), cachedBlob) : null;
      if (decoded) {
        const isReadingCorrect = isReadingFilled
          ? validateField(readingInput, decoded.reading, true)
          : false;
        const isMeaningCorrect = isMeaningFilled
          ? validateField(meaningInput, decoded.meaning, false)
          : false;
        const isCardCorrect =
          skipEnglish && !isMeaningFilled ? isReadingCorrect : isReadingCorrect && isMeaningCorrect;

        const outcome = isCardCorrect
          ? 'correct'
          : isReadingCorrect || isMeaningCorrect
            ? 'partial'
            : 'incorrect';
        const updatedCard = { ...currentCard, ...decoded };
        applyServerRevealToCurrentCard(decoded);
        applyOutcomeState(updatedCard, outcome, undefined, true);

        kanjiBatchBufferRef.current.push({
          item_id: String(currentCard.id),
          action: 'grade',
          reading_input: readingInput,
          meaning_input: meaningInput,
          skip_english: Boolean(skipEnglish),
        });
        if (kanjiBatchBufferRef.current.length >= 3) {
          flushKanjiBatch();
        }
        return true;
      }
    }

    gradingInFlightRef.current = true;
    setIsGrading(true);
    ensureQuizSessionId(initialQueueLength || queue.length)
      .then((activeSessionId) =>
        gradePracticeAnswer({
          session_id: activeSessionId,
          mode_key: level === 'SRS' ? null : practiceModeKey,
          item_id: String(currentCard.id),
          category: currentCard._source || category,
          reading_input: readingInput,
          meaning_input: meaningInput,
          skip_english: Boolean(skipEnglish),
          is_srs_mode: level === 'SRS',
        })
      )
      .then((res) => {
        const updatedCard = res?.reveal ? { ...currentCard, ...res.reveal } : currentCard;
        applyServerRevealToCurrentCard(res?.reveal);
        applyOutcomeState(updatedCard, res?.outcome || 'incorrect', res?.passed_srs, true);
      })
      .catch((err) => {
        setValidationError(err?.message || 'Could not grade answer.');
      })
      .finally(() => {
        gradingInFlightRef.current = false;
        setIsGrading(false);
      });
    return true;
  };

  const handleSkip = async () => {
    if (status !== 'idle' || gradingInFlightRef.current) return;
    setValidationError('');
    const currentCard = queue[currentIndex];
    if (!currentCard) return;

    if (isGuest) {
      const reveal = decodeGuestReveal(currentCard);
      const updatedCard = { ...currentCard, ...reveal };
      applyServerRevealToCurrentCard(reveal);
      applyGuestLocalOutcome(updatedCard, 'incorrect', true);
      return;
    }

    if (isWindowBatchedCategory && level !== 'SRS') {
      const cachedBlob = kanjiWindowCacheRef.current.get(String(currentCard.id));
      const decoded = cachedBlob ? decodeKanjiAnswerBlob(String(currentCard.id), cachedBlob) : null;
      if (decoded) {
        const updatedCard = { ...currentCard, ...decoded };
        applyServerRevealToCurrentCard(decoded);
        applyOutcomeState(updatedCard, 'incorrect', false, true);

        kanjiBatchBufferRef.current.push({
          item_id: String(currentCard.id),
          action: 'reveal',
          reading_input: '',
          meaning_input: '',
          skip_english: category === 'kana',
        });
        if (kanjiBatchBufferRef.current.length >= 3) {
          flushKanjiBatch();
        }
        return;
      }
    }

    gradingInFlightRef.current = true;
    setIsGrading(true);
    try {
      const activeSessionId = await ensureQuizSessionId(initialQueueLength || queue.length);
      const res = await revealPracticeCard({
        session_id: activeSessionId,
        mode_key: level === 'SRS' ? null : practiceModeKey,
        item_id: String(currentCard.id),
        category: currentCard._source || category,
        is_srs_mode: level === 'SRS',
      });
      const updatedCard = res?.reveal ? { ...currentCard, ...res.reveal } : currentCard;
      applyServerRevealToCurrentCard(res?.reveal);
      applyOutcomeState(updatedCard, 'incorrect', false, true);
    } catch (err) {
      setValidationError(err?.message || 'Could not reveal card.');
    } finally {
      gradingInFlightRef.current = false;
      setIsGrading(false);
    }
  };

  const getCompletedIdsUpTo = (q, uptoIdx) => {
    const startIdx = Math.min(batchStartIndexRef.current, q.length);
    const endIdx = Math.min(uptoIdx, q.length - 1);
    if (endIdx < startIdx) return [];
    const remainingIds = new Set(
      q.slice(endIdx + 1).map((item) => String(item.parent_id || item.id)).filter(Boolean)
    );
    const seen = new Set();
    const completed = [];
    for (let i = startIdx; i <= endIdx; i += 1) {
      const id = String(q[i]?.parent_id || q[i]?.id || '');
      if (id && !remainingIds.has(id) && !seen.has(id)) {
        seen.add(id);
        completed.push(id);
      }
    }
    return completed;
  };

  const refillNextRollingBatch = async (uptoIdx, { throwOnError = false } = {}) => {
    if (!practiceModeKey || level === 'SRS') return 0;
    if (rollingAdvancePromiseRef.current) return rollingAdvancePromiseRef.current;

    const currentQueue = queueRef.current;
    const loadedUniqueCount = new Set(currentQueue.map((item) => String(item.id)).filter(Boolean)).size;
    const remainingNeeded = Math.max(0, targetQueueLengthRef.current - loadedUniqueCount);
    if (remainingNeeded <= 0) return 0;

    const completedIds = getCompletedIdsUpTo(currentQueue, uptoIdx);
    if (completedIds.length === 0) return 0;

    const run = (async () => {
      try {
        let returnedCards = [];
        if (isGuest) {
          const { apiCategory, apiSubType } = resolvePracticeApiQuery(category, vocabType);
          const excludeIds = currentQueue
            .map((item) => String(item.parent_id || item.id))
            .filter(Boolean)
            .slice(-200);
          const res = await startOrResumePracticeSession({
            category: apiCategory,
            level,
            subType: apiSubType,
            amount: Math.min(ROLLING_REFILL_BATCH_SIZE, remainingNeeded),
            excludeIds,
          });
          returnedCards = Array.isArray(res?.cards) ? res.cards : [];
        } else {
          const res = await advancePracticeBatch({ modeKey: practiceModeKey, completedIds });
          returnedCards = Array.isArray(res?.cards) ? res.cards : [];
        }
        if (returnedCards.length === 0) return 0;

        setDeckData(returnedCards);
        const existingInTail = new Set(
          queueRef.current
            .slice(batchStartIndexRef.current)
            .map((item) => String(item.parent_id || item.id))
            .filter(Boolean)
        );
        const freshCards = returnedCards.filter((c) => !existingInTail.has(String(c.id)));
        const loadedNow = new Set(queueRef.current.map((item) => String(item.id)).filter(Boolean)).size;
        const stillNeeded = Math.max(0, targetQueueLengthRef.current - loadedNow);
        const { sessionDeck: extraNormalized } = buildNormalizedSessionDeck(
          freshCards,
          category,
          Math.min(stillNeeded, freshCards.length || stillNeeded)
        );
        batchStartIndexRef.current = uptoIdx + 1;
        if (extraNormalized.length > 0) {
          setQueue((prev) => [...prev, ...extraNormalized]);
        }
        return extraNormalized.length;
      } catch (err) {
        if (throwOnError) throw err;
        console.warn('Background rolling batch refill deferred:', err?.message || err);
        return 0;
      } finally {
        rollingAdvancePromiseRef.current = null;
      }
    })();

    rollingAdvancePromiseRef.current = run;
    return run;
  };

  useEffect(() => {
    if (appState !== 'playing' || !practiceModeKey || level === 'SRS') return;
    if (!Array.isArray(queue) || queue.length === 0) return;
    const loadedUniqueCount = new Set(queue.map((item) => String(item.id)).filter(Boolean)).size;
    if (loadedUniqueCount >= targetQueueLengthRef.current) return;
    const refillThreshold = Math.min(12, Math.max(4, Math.floor(queue.length / 2)));
    if (currentIndex >= queue.length - refillThreshold) {
      refillNextRollingBatch(currentIndex, { throwOnError: false });
    }
  }, [appState, isGuest, practiceModeKey, level, queue, currentIndex]);

  const handleNext = async () => {
    if (isTransitioning.current) return;
    isTransitioning.current = true;
    setTimeout(() => {
      isTransitioning.current = false;
    }, 300);

    if (currentIndex + 1 >= queue.length) {
      const loadedUniqueCount = new Set(queue.map((item) => String(item.id)).filter(Boolean)).size;
      if (practiceModeKey && level !== 'SRS' && loadedUniqueCount < targetQueueLengthRef.current) {
        try {
          const added = await refillNextRollingBatch(currentIndex, { throwOnError: true });
          if (added > 0) {
            setCurrentIndex((prev) => prev + 1);
            setReadingInput('');
            setMeaningInput('');
            setStatus('idle');
            return;
          }
        } catch (err) {
          setValidationError(err?.message || 'Please slow down slightly before loading the next batch.');
          return;
        }
      }

      setAppState('finished');
      if (isGuest) {
        const gComp = recordGuestSessionComplete({
          queueLength: initialQueueLength || queue.length,
          correctCount,
          hadFailure: failedItems.length > 0,
        });
        if (gComp?.leveledUpTo) setTimeout(() => setLeveledUpTo(gComp.leveledUpTo), 500);
        setXpSaved(true);
        return;
      }
      setIsSavingXP(true);
      if (!isGuest && practiceModeKey && level !== 'SRS') {
        const completedIds = getCompletedIdsUpTo(queue, queue.length - 1);
        if (completedIds.length > 0) {
          advancePracticeBatch({ modeKey: practiceModeKey, completedIds })
            .then((res) => {
              if (Array.isArray(res?.cards) && res.cards.length > 0) {
                setDeckData(res.cards);
              }
            })
            .catch((err) => {
              console.warn('Rolling batch advance skipped/deferred:', err?.message || err);
            });
        }
      }
      try {
        flushKanjiBatch();
        if (pendingSyncPromisesRef.current.size > 0) {
          await Promise.allSettled([...pendingSyncPromisesRef.current]);
        }
        const res = await persistQuizCompletion({
          score,
          quizSessionId: quizSessionId || quizSessionIdRef.current,
          category,
          queueLength: queue.length,
        });
        if (res.leveledUpTo) setTimeout(() => setLeveledUpTo(res.leveledUpTo), 500);
        setXpSaved(res.xpSaved);
      } catch (error) {
        console.error('Quiz Engine Terminal Log [Save XP]:', error);
        setXpSaved(false);
        setValidationError('Progress cached locally for offline sync.');
      } finally {
        setIsSavingXP(false);
      }
      return;
    }

    setCurrentIndex((prev) => prev + 1);
    setReadingInput('');
    setMeaningInput('');
    setStatus('idle');
  };

  useEffect(() => {
    if (appState !== 'playing' || !isWindowBatchedCategory || isGuest || level === 'SRS') return;
    if (!Array.isArray(queue) || queue.length === 0) return;
    const windowStart = Math.floor(currentIndex / 3) * 3;
    prefetchKanjiWindow(queue.slice(windowStart, windowStart + 3));
    if (currentIndex >= windowStart + 1 && windowStart + 3 < queue.length) {
      prefetchKanjiWindow(queue.slice(windowStart + 3, windowStart + 6));
    }
  }, [appState, currentIndex, queue, category, isGuest, level, practiceModeKey]);

  useEffect(() => {
    if (appState === 'playing' && status === 'idle' && !persistence.showSaveModal) {
      setTimeout(() => {
        const el = document.getElementById('reading-input');
        if (el) el.focus();
      }, 50);
    }
  }, [status, currentIndex, appState, persistence.showSaveModal]);

  const { navigateBack: rawNavigateBack } = useQuizNavigation({
    router,
    appState,
    setAppState,
    level,
    setLevel,
    vocabType,
    setVocabType,
    category,
    setDeckData,
    setTotalDbCount,
    returnTo,
    initialEntryState,
    initialEntryLevel,
  });

  const navigateBack = () => {
    flushKanjiBatch({ keepalive: true });
    rawNavigateBack();
  };

  const retryMistakes = () => {
    if (failedItems.length === 0) return;
    targetQueueLengthRef.current = failedItems.length;
    batchStartIndexRef.current = 0;
    rollingAdvancePromiseRef.current = null;
    setQueue(failedItems);
    setInitialQueueLength(failedItems.length);
    setFailedItems([]);
    setCurrentIndex(0);
    setScore(0);
    setCorrectCount(0);
    setCurrentStreak(0);
    setMaxStreak(0);
    setStatus('idle');
    setReadingInput('');
    setMeaningInput('');
    setValidationError('');
    setXpSaved(false);
    setLeveledUpTo(null);
    isTransitioning.current = false;
    quizSessionIdRef.current = null;
    quizSessionPromiseRef.current = null;
    setQuizSessionId(null);
    setAppState('playing');
    sessionAttemptsRef.current = new Set();
    if (!isGuest) {
      ensureQuizSessionId(failedItems.length, { forceNew: true }).catch((e) => {
        console.error('Failed to start retry session token', e);
      });
    }
  };

  const handleSwitchDeck = async () => {
    try {
      if (isGuest) {
        const { apiCategory, apiSubType } = resolvePracticeApiQuery(category, vocabType);
        const res = await startOrResumePracticeSession({
          category: apiCategory,
          level,
          subType: apiSubType,
          amount: Math.min(100, parseInt(cardAmount, 10) || 100),
          excludeIds: deckData.map((c) => String(c.id)).slice(0, 200),
        });
        if (Array.isArray(res?.cards)) setDeckData(res.cards);
        return;
      }
      const res = await switchPracticeBatch({ modeKey: practiceModeKey, amount: parseInt(cardAmount, 10) || 100 });
      if (Array.isArray(res?.cards)) {
        setDeckData(res.cards);
      }
    } catch (err) {
      setValidationError(err?.message || 'Unable to switch deck.');
    }
  };

  return {
    appState,
    isGuest,
    practiceModeKey,
    handleSwitchDeck,
    setAppState,
    level,
    setLevel,
    vocabType,
    setVocabType,
    isLoading,
    totalDbCount,
    deckData,
    cardAmount,
    setCardAmount,
    saves: persistence.saves,
    queue,
    initialQueueLength,
    currentIndex,
    readingInput,
    setReadingInput,
    meaningInput,
    setMeaningInput,
    status,
    score,
    validationError,
    setValidationError,
    isGrading,
    isSavingXP,
    xpSaved,
    leveledUpTo,
    setLeveledUpTo,
    showSaveModal: persistence.showSaveModal,
    setShowSaveModal: persistence.setShowSaveModal,
    saveName: persistence.saveName,
    setSaveName: persistence.setSaveName,
    confirmModal: persistence.confirmModal,
    setConfirmModal: persistence.setConfirmModal,
    failedItems,
    retryMistakes,
    srsSessionStats,
    loadLevelData,
    loadVocabData,
    startNewSession,
    loadSave: persistence.loadSave,
    deleteSave: persistence.deleteSave,
    saveAndQuit: persistence.saveAndQuit,
    navigateBack,
    handleVocabAnswer,
    handleSubmit,
    handleSkip,
    handleNext,
  };
};
