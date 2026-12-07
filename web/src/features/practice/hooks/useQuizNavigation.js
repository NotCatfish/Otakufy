import { useEffect, useRef } from 'react';

function buildHash(state, level, vocabType) {
  return `#state=${state}&level=${level || ''}&vocabType=${vocabType || ''}`;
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
  returnTo = null,
  initialEntryState = 'select_level',
  initialEntryLevel = null,
}) {
  const isHashChangeRef = useRef(false);
  const isMountedRef = useRef(false);
  const historyIdxRef = useRef(
    typeof window !== 'undefined' && window.history.state?.idx ? window.history.state.idx : 0
  );

  useEffect(() => {
    if (!isMountedRef.current) {
      isMountedRef.current = true;
      if (!window.location.hash) {
        window.history.replaceState(
          { isOtakufy: true, idx: historyIdxRef.current },
          '',
          buildHash(appState, level, vocabType)
        );
      }
      return;
    }

    if (isHashChangeRef.current) {
      isHashChangeRef.current = false;
      return;
    }

    const newHash = buildHash(appState, level, vocabType);
    if (window.location.hash !== newHash) {
      historyIdxRef.current += 1;
      window.history.pushState({ isOtakufy: true, idx: historyIdxRef.current }, '', newHash);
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
      return { state: 'select_level', level: null, vocabType };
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

    if (appState === 'finished') setDeckData([]);

    isHashChangeRef.current = true;
    setAppState(target.state);
    setLevel(target.level);
    setVocabType(target.vocabType);

    historyIdxRef.current += 1;
    window.history.pushState(
      { isOtakufy: true, idx: historyIdxRef.current },
      '',
      buildHash(target.state, target.level, target.vocabType)
    );
  };

  useEffect(() => {
    const handlePopState = (e) => {
      const newIdx = e.state?.idx || 0;
      const currentIdx = historyIdxRef.current;

      if (newIdx < currentIdx) {
        navigateBack();
      } else {
        historyIdxRef.current = newIdx;
        window.history.replaceState(
          { isOtakufy: true, idx: historyIdxRef.current },
          '',
          buildHash(appState, level, vocabType)
        );
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  });

  return { navigateBack };
}
