import { useEffect, useState } from 'react';
import { buildSaveKey, getDbVocabType } from '../services/deckCacheService';
import { enrichCardSenses } from '../utils/quizDeckBuilder';

function deriveFallbackModeKey(category, level, typeId) {
  if (!level || level === 'SRS') return null;
  const apiCategory = category === 'random' ? 'all' : category;
  const dbType = typeId ? getDbVocabType(typeId) : null;
  let apiSubType = null;
  if (category === 'vocabulary' || category === 'grammar') {
    apiSubType = typeId === 'random' ? null : dbType;
  } else if (category === 'listening') {
    apiSubType = typeId || 'random';
  }
  const rawLvl = String(level).trim();
  const lvl = rawLvl.toUpperCase() in { N1: 1, N2: 1, N3: 1, N4: 1, N5: 1 }
    ? rawLvl.toUpperCase()
    : rawLvl.toLowerCase() === 'global'
      ? 'Global'
      : 'Random';
  if (apiSubType && !['random', 'all'].includes(String(apiSubType).toLowerCase())) {
    return `practice:${apiCategory}:${lvl}:${String(apiSubType).toLowerCase()}`;
  }
  return `practice:${apiCategory}:${lvl}`;
}

const DECODED_SAVE_FIELDS = ['reading', 'readings', 'meaning', 'meanings', 'senses', 'answer', 'correct_answer', 'explanation'];

function stripDecodedFieldsForSave(card) {
  if (!card || typeof card !== 'object') return card;
  if (!card._ab && !card._parent_ab) return card;
  const cleaned = { ...card };
  for (const field of DECODED_SAVE_FIELDS) {
    if (field in cleaned) delete cleaned[field];
  }
  return cleaned;
}

export function useQuizPersistence({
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
  loadDeck,
}) {
  const [saves, setSaves] = useState([null, null]);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [confirmModal, setConfirmModal] = useState({ isOpen: false, message: '', onConfirm: null });

  const getSaveKey = () => buildSaveKey(category, level, vocabType);

  // Recover mid-session state on page reload, or re-fetch deck if metadata is present
  useEffect(() => {
    if (appState === 'playing' && deckData.length === 0 && !isLoading) {
      const autoSave = sessionStorage.getItem('otakufy_autosave');
      if (autoSave) {
        try {
          const parsed = JSON.parse(autoSave);
          const enrichedQueue = (parsed.queue || []).map(enrichCardSenses);
          setTimeout(() => {
            setQueue(enrichedQueue);
            setCurrentIndex(parsed.currentIndex);
            setScore(parsed.score);
            setStatus(parsed.status || 'idle');
            setQuizSessionId(parsed.quizSessionId || null);
            if (setPracticeModeKey) {
              setPracticeModeKey(
                parsed.practiceModeKey || deriveFallbackModeKey(category, parsed.level || level, vocabType)
              );
            }
            setInitialQueueLength(parsed.initialQueueLength || enrichedQueue.length);
            setDeckData(enrichedQueue);
          }, 0);
          return;
        } catch (e) {
          console.warn('Failed to parse autosave', e);
        }
      }
    }

    if ((appState === 'playing' && deckData.length === 0 && !isLoading) || (appState === 'setup' && totalDbCount === null && deckData.length === 0 && !isLoading)) {
      if (level) {
        if (category === 'vocabulary' || category === 'grammar') {
          if (vocabType) loadDeck(level, vocabType);
        } else if (category === 'comprehension') {
          loadDeck(level, 'random');
        } else {
          loadDeck(level);
        }
      } else {
        setAppState('select_level');
        setLevel(null);
        setVocabType(null);
      }
    }
  }, [appState, deckData.length, isLoading, level, vocabType, category, totalDbCount]);

  // Persist session backup to survive refreshes
  useEffect(() => {
    if (appState === 'playing' && queue.length > 0) {
      sessionStorage.setItem(
        'otakufy_autosave',
        JSON.stringify({
          queue,
          currentIndex,
          score,
          category,
          level,
          status,
          quizSessionId,
          practiceModeKey,
          initialQueueLength,
        })
      );
    } else if (appState === 'finished' || appState === 'select_level') {
      sessionStorage.removeItem('otakufy_autosave');
    }
  }, [queue, currentIndex, score, status, appState, category, level, quizSessionId, practiceModeKey, initialQueueLength]);

  const loadSave = (slotIndex) => {
    const save = saves[slotIndex];
    if (!save) return;
    const enrichedQueue = (save.queue || []).map(enrichCardSenses);
    setDeckData(enrichedQueue);
    setQueue(enrichedQueue);
    setCurrentIndex(save.currentIndex);
    setScore(save.score);
    setInitialQueueLength(save.initialQueueLength || enrichedQueue.length);
    setFailedItems([]);
    if (setPracticeModeKey) {
      setPracticeModeKey(save.practiceModeKey || deriveFallbackModeKey(category, level, vocabType));
    }
    setStatus('idle');
    setReadingInput('');
    setMeaningInput('');
    setAppState('playing');
  };

  const deleteSave = (slotIndex) => {
    setConfirmModal({
      isOpen: true,
      message: `Are you sure you want to delete Slot ${slotIndex + 1}?`,
      onConfirm: () => {
        const localSaves = JSON.parse(localStorage.getItem('otakufy_saves') || '{}');
        const saveKey = getSaveKey();
        if (localSaves[saveKey]) {
          localSaves[saveKey][slotIndex] = null;
          localStorage.setItem('otakufy_saves', JSON.stringify(localSaves));
          setSaves(localSaves[saveKey]);
        }
        setConfirmModal({ isOpen: false, message: '', onConfirm: null });
      },
    });
  };

  const saveAndQuit = (slotIndex) => {
    const executeSave = () => {
      const localSaves = JSON.parse(localStorage.getItem('otakufy_saves') || '{}');
      const saveKey = getSaveKey();
      if (!localSaves[saveKey]) localSaves[saveKey] = [null, null];

      localSaves[saveKey][slotIndex] = {
        date: new Date().toISOString(),
        name: saveName.trim() !== '' ? saveName.trim() : null,
        queue: queue.map(stripDecodedFieldsForSave),
        currentIndex,
        score,
        initialQueueLength,
      };
      localStorage.setItem('otakufy_saves', JSON.stringify(localSaves));

      setShowSaveModal(false);
      setSaveName('');

      if (category === 'vocabulary' || category === 'grammar') {
        setAppState('select_vocab_type');
      } else {
        setAppState('select_level');
        setLevel(null);
      }
      setConfirmModal({ isOpen: false, message: '', onConfirm: null });
    };

    if (saves[slotIndex]) {
      setConfirmModal({
        isOpen: true,
        message: `Slot ${slotIndex + 1} is already full. Overwrite?`,
        onConfirm: executeSave,
      });
    } else {
      executeSave();
    }
  };

  return {
    saves,
    setSaves,
    showSaveModal,
    setShowSaveModal,
    saveName,
    setSaveName,
    confirmModal,
    setConfirmModal,
    loadSave,
    deleteSave,
    saveAndQuit,
  };
}
