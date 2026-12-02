import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../auth/frontend/supabaseClient';
import PracticeRepository from '../repositories/PracticeRepository';
import { validateField } from '../utils/validationUtils';
import { prefetchCategory } from '../utils/prefetchCategory';
import { SETTINGS_KEYS, getSetting } from '../../profile/utils/settingsUtils';
import {
  CATEGORY_TABLE_MAP,
  advancePracticeBatch,
  buildDeckCacheKey,
  buildSaveKey,
  getDbVocabType,
  readDeckCache,
  startOrResumePracticeSession,
  switchPracticeBatch,
  writeDeckCache,
} from '../services/deckCacheService';
import { persistQuizCompletion } from '../services/quizCompletionService';
import {
  buildNormalizedSessionDeck,
  calculateCardXP,
  parseInitialQuizParam,
  reshuffleCard,
} from '../utils/quizDeckBuilder';
import { useQuizNavigation } from './useQuizNavigation';
import { useQuizPersistence } from './useQuizPersistence';

export const useQuizEngine = (category) => {
  const router = useRouter();
  const [appState, setAppState] = useState(() => parseInitialQuizParam('state', 'select_level'));
  const [level, setLevel] = useState(() => parseInitialQuizParam('level', null));
  const [vocabType, setVocabType] = useState(() => parseInitialQuizParam('vocabType', null));
  const [isLoading, setIsLoading] = useState(false);
  const [totalDbCount, setTotalDbCount] = useState(null);
  const [isGuest, setIsGuest] = useState(true);
  const [practiceModeKey, setPracticeModeKey] = useState(null);
  const [gateModalState, setGateModalState] = useState({
    isOpen: false,
    variant: 'guest_limit',
    requestedAmount: 40,
    remainingSeconds: 0,
  });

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
  const [isSavingXP, setIsSavingXP] = useState(false);
  const [xpSaved, setXpSaved] = useState(false);
  const [leveledUpTo, setLeveledUpTo] = useState(null);
  const [unlockedBadges, setUnlockedBadges] = useState([]);
  const [failedItems, setFailedItems] = useState([]);
  const [initialQueueLength, setInitialQueueLength] = useState(0);
  const [quizSessionId, setQuizSessionId] = useState(null);

  const sessionAttemptsRef = useRef(new Set());
  const srsSessionStats = useRef({});
  const emptySubmitRef = useRef(0);
  const isTransitioning = useRef(false);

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
        const apiCategory = category === 'random' ? 'all' : category;
        const dbType = vocabType ? getDbVocabType(vocabType) : null;
        const apiSubType =
          category === 'vocabulary' || category === 'grammar'
            ? (vocabType === 'random' ? null : dbType)
            : category === 'listening'
            ? vocabType || 'random'
            : null;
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
    if (!user) {
      setAppState('srs_unauth');
      setLevel(null);
      return null;
    }

    let srsQuery = supabase
      .from('srs_reviews')
      .select('item_id, category')
      .eq('user_id', user.id)
      .eq('is_completed', false);
    if (category !== 'random') srsQuery = srsQuery.eq('category', category);

    const { data: dueItems, error: srsError } = await srsQuery;
    if (srsError) throw srsError;

    if (!dueItems || dueItems.length === 0) {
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

    const grouped = dueItems.reduce((acc, curr) => {
      if (!acc[curr.category]) acc[curr.category] = [];
      acc[curr.category].push(curr.item_id);
      return acc;
    }, {});

    const results = await Promise.all(
      Object.entries(grouped).map(async ([cat, ids]) => {
        const table = CATEGORY_TABLE_MAP[cat] || 'kanji_data';
        const { data } = await supabase.from(table).select('*').in('id', ids);
        return (data || []).map((d) => ({ ...d, _source: cat }));
      })
    );
    return results.flat();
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
    initialQueueLength,
    setInitialQueueLength,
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

    const dbType = typeId ? getDbVocabType(typeId) : null;
    const cacheKey = buildDeckCacheKey(category, resolvedLevel, typeId);
    const saveKey = buildSaveKey(category, resolvedLevel, typeId);

    setIsLoading(true);
    try {
      let combinedData = [];

      if (resolvedLevel === 'SRS') {
        const srsRows = await loadSrsDeck(resolvedLevel, typeId);
        if (!srsRows) return;
        combinedData = srsRows;
        setTotalDbCount(combinedData.length);
        setPracticeModeKey(null);
      } else {
        const apiCategory = category === 'random' ? 'all' : category;
        const apiSubType =
          category === 'vocabulary' || category === 'grammar'
            ? (typeId === 'random' ? null : dbType)
            : category === 'listening'
            ? typeId || 'random'
            : null;
        const sessionRes = await startOrResumePracticeSession({
          category: apiCategory,
          level: resolvedLevel,
          subType: apiSubType,
          amount: null,
        });
        let rows = Array.isArray(sessionRes?.cards) ? sessionRes.cards : [];
        if (category === 'vocabulary' && typeId === 'random') {
          const allowed = new Set(['kanji_reading', 'kanji_writing', 'paraphrase', 'usage']);
          rows = rows.filter((row) => allowed.has(row.question_type));
        } else if (category === 'grammar' && typeId === 'random') {
          const allowed = new Set(['fill_in_the_blank', 'scramble']);
          rows = rows.filter((row) => allowed.has(row.question_type));
        }
        combinedData = rows.map((d) => ({ ...d, _source: d._source || (category === 'random' ? d._source : category) }));
        setTotalDbCount(sessionRes?.full_total_in_pool ?? sessionRes?.total_in_pool ?? combinedData.length);
        setPracticeModeKey(sessionRes?.mode_key || null);
      }

      if (!combinedData || combinedData.length === 0) {
        setAppState('deck_empty');
        setLevel(null);
        if (category === 'vocabulary' || category === 'grammar' || category === 'listening') {
          setVocabType(null);
        }
        return;
      }

      if (resolvedLevel !== 'SRS') await writeDeckCache(cacheKey, combinedData);

      setDeckData(combinedData);
      setCardAmount(Math.min(20, combinedData.length));
      const localSaves = JSON.parse(localStorage.getItem('otakufy_saves') || '{}');
      persistence.setSaves(localSaves[saveKey] || [null, null]);
      setAppState('setup');
    } catch (err) {
      console.error('Failed to load deck:', err);
      setAppState('db_error');
      setLevel(null);
      if (category === 'vocabulary' || category === 'grammar' || category === 'listening') {
        setVocabType(null);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const loadLevelData = (lvl) => loadDeck(lvl);
  const loadVocabData = (lvl, type) => loadDeck(lvl, type);

  const startNewSession = async (overrideAmount = null) => {
    const amount = overrideAmount !== null ? parseInt(overrideAmount, 10) : parseInt(cardAmount, 10);
    const minRequired = Math.min(1, deckData.length);
    if (isNaN(amount) || amount < minRequired) {
      setValidationError(`Minimum card amount should be ${minRequired}.`);
      return;
    }

    if (isGuest && amount > 30 && level !== 'SRS') {
      setGateModalState({
        isOpen: true,
        variant: 'guest_limit',
        requestedAmount: amount,
        remainingSeconds: 0,
      });
      return;
    }

    const effectiveAmount = isGuest ? Math.min(amount, 30, deckData.length) : Math.min(amount, deckData.length);
    const { sessionDeck, finalAmount } = buildNormalizedSessionDeck(deckData, category, effectiveAmount);
    setQueue(sessionDeck);
    setInitialQueueLength(sessionDeck.length);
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
    setAppState('playing');

    try {
      const { data: sid } = await PracticeRepository.startQuizSession(finalAmount);
      if (sid) setQuizSessionId(sid);
    } catch (e) {
      console.error('Failed to generate secure session token', e);
    }
  };

  const submitReview = (isCorrect) => {
    if (queue.length === 0 || currentIndex >= queue.length) return;
    const currentItem = queue[currentIndex];
    const itemId = currentItem.parent_id || currentItem.id;
    if (sessionAttemptsRef.current.has(itemId)) return;

    sessionAttemptsRef.current.add(itemId);
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session?.user) return;
      PracticeRepository.submitReview({
        p_category: currentItem._source || category,
        p_item_id: itemId,
        p_is_correct: isCorrect,
      }).then(({ error }) => {
        if (error) console.error('SRS Update Error Details:', JSON.stringify(error));
      });
    });
  };

  const processSRSSync = (isCorrect, currentItem) => {
    if (level !== 'SRS') {
      submitReview(isCorrect);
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

    const passedThreshold = (stats.attempts === 1 && isCorrect) || stats.points >= 4;
    if (passedThreshold) {
      supabase.auth.getUser().then(({ data: { user } }) => {
        if (!user) return;
        supabase
          .from('srs_reviews')
          .update({
            is_completed: true,
            attempts_count: stats.attempts,
            correct_attempts: stats.correct,
            points_at_completion: stats.points,
          })
          .eq('item_id', itemId)
          .eq('user_id', user.id)
          .then();
      });
    }
    return passedThreshold;
  };

  const recordOutcome = (card, outcome) => {
    if (outcome === 'correct') {
      const passed = processSRSSync(true, card);
      setStatus('correct');
      setScore((prev) => prev + calculateCardXP(card, level));
      setCorrectCount((prev) => prev + 1);
      setCurrentStreak((prev) => {
        const next = prev + 1;
        setMaxStreak((m) => Math.max(m, next));
        return next;
      });
      if (!passed) setQueue((prev) => [...prev, reshuffleCard(card)]);
      return;
    }

    processSRSSync(false, card);
    setStatus(outcome);
    if (outcome === 'partial') {
      setScore((prev) => prev + calculateCardXP(card, level, true));
    }
    setCurrentStreak(0);
    setFailedItems((prev) => (prev.find((item) => item.id === card.id) ? prev : [...prev, card]));
    setQueue((prev) => [...prev, reshuffleCard(card)]);
  };

  const handleVocabAnswer = (selectedOption) => {
    if (status !== 'idle') return;
    setReadingInput(selectedOption);
    const currentCard = queue[currentIndex];
    recordOutcome(currentCard, selectedOption === currentCard.answer ? 'correct' : 'incorrect');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (status !== 'idle') return;
    setValidationError('');

    const skipEnglish = getSetting(SETTINGS_KEYS.SKIP_ENGLISH_MEANING, false);
    const isReadingFilled = readingInput.trim().length > 0;
    const isMeaningFilled = meaningInput.trim().length > 0;

    if ((!isReadingFilled && !isMeaningFilled) || (skipEnglish && !isReadingFilled)) {
      const now = Date.now();
      if (now - emptySubmitRef.current < 500) return;
      if (now - emptySubmitRef.current < 2000) {
        handleSkip();
        return;
      }
      emptySubmitRef.current = now;
      setValidationError('Press Enter again to skip.');
      return;
    }

    const currentCard = queue[currentIndex];
    const isReadingCorrect = isReadingFilled
      ? validateField(readingInput, currentCard.reading, true)
      : false;
    const isMeaningCorrect = isMeaningFilled
      ? validateField(meaningInput, currentCard.meaning, false)
      : false;
    const isCardCorrect =
      skipEnglish && !isMeaningFilled ? isReadingCorrect : isReadingCorrect && isMeaningCorrect;

    if (isCardCorrect) recordOutcome(currentCard, 'correct');
    else if (isReadingCorrect || isMeaningCorrect) recordOutcome(currentCard, 'partial');
    else recordOutcome(currentCard, 'incorrect');
  };

  const handleSkip = () => {
    if (status !== 'idle') return;
    setValidationError('');
    recordOutcome(queue[currentIndex], 'incorrect');
  };

  const handleNext = async () => {
    if (isTransitioning.current) return;
    isTransitioning.current = true;
    setTimeout(() => {
      isTransitioning.current = false;
    }, 300);

    if (currentIndex + 1 >= queue.length) {
      setAppState('finished');
      setIsSavingXP(true);
      if (!isGuest && practiceModeKey && level !== 'SRS') {
        const completedIds = queue.map((q) => q.parent_id || q.id).filter(Boolean);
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
      try {
        const res = await persistQuizCompletion({
          score,
          quizSessionId,
          category,
          correctCount,
          maxStreak,
          queueLength: queue.length,
        });
        if (res.leveledUpTo) setTimeout(() => setLeveledUpTo(res.leveledUpTo), 500);
        if (res.unlockedBadges) setTimeout(() => setUnlockedBadges(res.unlockedBadges), 1000);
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
    if (appState === 'playing' && status === 'idle' && !persistence.showSaveModal) {
      setTimeout(() => {
        const el = document.getElementById('reading-input');
        if (el) el.focus();
      }, 50);
    }
  }, [status, currentIndex, appState, persistence.showSaveModal]);

  const { navigateBack } = useQuizNavigation({
    router,
    appState,
    setAppState,
    level,
    setLevel,
    vocabType,
    setVocabType,
    category,
    setDeckData,
  });

  const retryMistakes = () => {
    if (failedItems.length === 0) return;
    setQueue(failedItems);
    setInitialQueueLength(failedItems.length);
    setFailedItems([]);
    setCurrentIndex(0);
    setScore(0);
    setCorrectCount(0);
    setAppState('playing');
    sessionAttemptsRef.current = new Set();
  };

  const confirmDemoLimitStart = () => {
    setGateModalState((prev) => ({ ...prev, isOpen: false }));
    setCardAmount(30);
    startNewSession(30);
  };

  const handleSwitchDeck = async () => {
    if (isGuest || !practiceModeKey) {
      setGateModalState({
        isOpen: true,
        variant: 'guest_limit',
        requestedAmount: 31,
        remainingSeconds: 0,
      });
      return;
    }
    try {
      const res = await switchPracticeBatch({ modeKey: practiceModeKey, amount: parseInt(cardAmount, 10) || 100 });
      if (Array.isArray(res?.cards)) {
        setDeckData(res.cards);
      }
    } catch (err) {
      if (err?.status === 429) {
        setGateModalState({
          isOpen: true,
          variant: 'switch_cooldown',
          requestedAmount: 0,
          remainingSeconds: err?.detail?.remaining_seconds || 1800,
        });
      } else {
        setValidationError(err?.message || 'Unable to switch deck.');
      }
    }
  };

  return {
    appState,
    isGuest,
    practiceModeKey,
    gateModalState,
    setGateModalState,
    confirmDemoLimitStart,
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
    isSavingXP,
    xpSaved,
    leveledUpTo,
    setLeveledUpTo,
    unlockedBadges,
    setUnlockedBadges,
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
