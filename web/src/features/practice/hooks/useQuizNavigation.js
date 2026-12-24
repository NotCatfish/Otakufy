import { useEffect, useRef } from 'react';

function buildHash(state, level, vocabType) {
  const safeLevel = state === 'select_level' ? '' : (level || '');
  const safeVocabType = state === 'select_level' || state === 'select_vocab_type' ? '' : (vocabType || '');
  return `#state=${state}&level=${safeLevel}&vocabType=${safeVocabType}`;
}

function parseHash(hashStr) {
  if (!hashStr || !hashStr.startsWith('#')) return null;
  const params = new URLSearchParams(hashStr.slice(1));
  const state = params.get('state');
  if (!state) return null;
  return {
    state,
    level: params.get('level') || null,
    vocabType: params.get('vocabType') || null,
  };
}

export function useQuizNavigation({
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
  returnTo = null,
  initialEntryState = 'select_level',
  initialEntryLevel = null,
}) {
  const isPopStateRef = useRef(false);
  const isMountedRef = useRef(false);

  useEffect(() => {
    const newHash = buildHash(appState, level, vocabType);
    if (!isMountedRef.current) {
      isMountedRef.current = true;
      if (window.location.hash !== newHash) {
        window.history.replaceState({ isOtakufyPractice: true }, '', newHash);
      }
      return;
    }

    if (isPopStateRef.current) {
      isPopStateRef.current = false;
      return;
    }

    if (window.location.hash !== newHash) {
      window.history.pushState({ isOtakufyPractice: true }, '', newHash);
    }
  }, [appState, level, vocabType]);

  const calculateBackTarget = () => {
    if (appState === 'finished') {
      return { state: 'select_level', level: null, vocabType: null };
    }
    if (appState === 'playing') {
      return { state: 'setup', level, vocabType };
    }
    if (appState === 'setup') {
      if (category === 'vocabulary' || category === 'grammar') {
        return { state: 'select_vocab_type', level, vocabType: null };
      }
      return { state: 'select_level', level: null, vocabType: null };
    }
    if (appState === 'select_vocab_type') {
      return { state: 'select_level', level: null, vocabType: null };
    }
    return null;
  };

  const navigateBack = () => {
    if (
      returnTo &&
      appState === initialEntryState &&
      level === initialEntryLevel &&
      (initialEntryState === 'setup' || initialEntryState === 'select_vocab_type' || initialEntryState === 'select_level')
    ) {
      router.push(returnTo);
      return;
    }

    const target = calculateBackTarget();
    if (!target) {
      router.push(returnTo || '/');
      return;
    }

    if (appState === 'finished' || target.state === 'select_level' || target.state === 'select_vocab_type') {
      setDeckData([]);
      if (setTotalDbCount) setTotalDbCount(null);
    }

    isPopStateRef.current = true;
    setAppState(target.state);
    setLevel(target.level);
    setVocabType(target.vocabType);

    window.history.replaceState(
      { isOtakufyPractice: true },
      '',
      buildHash(target.state, target.level, target.vocabType)
    );
  };

  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseHash(window.location.hash);
      if (!parsed) return;

      if ((appState === 'finished' && parsed.state !== 'finished') || parsed.state === 'select_level' || parsed.state === 'select_vocab_type') {
        setDeckData([]);
        if (setTotalDbCount) setTotalDbCount(null);
      }

      isPopStateRef.current = true;
      setAppState(parsed.state);
      setLevel(parsed.level);
      setVocabType(parsed.vocabType);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [appState, setAppState, setDeckData, setLevel, setVocabType]);

  return { navigateBack };
}
