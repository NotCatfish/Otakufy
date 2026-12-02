import React, { useEffect, useState } from 'react';
import ReturnButton from './ReturnButton';
import SmoothFade from '@/components/SmoothFade';
import RevealText from '@/components/RevealText';
import { useTransitionContext } from '@/context/TransitionContext';
import { useLanguage } from '@/context/LanguageContext';
import { fetchPracticeMeta } from '../services/deckCacheService';

export default function LevelSelector({ category, currentTheme, engineState }) {
  const { lang } = useLanguage();
  const { setLevel, setAppState, loadLevelData, isGuest } = engineState;
  const { triggerExitTransition, isExiting } = useTransitionContext();
  const [practiceMeta, setPracticeMeta] = useState(null);

  useEffect(() => {
    fetchPracticeMeta()
      .then((meta) => setPracticeMeta(meta))
      .catch(() => {});
  }, []);

  const handleLevelClick = async (lvl) => {
    if (isExiting) return;
    await triggerExitTransition();
    if (lvl === 'SRS') {
      loadLevelData(lvl);
    } else if (category === 'vocabulary' || category === 'grammar') {
      setLevel(lvl);
      setAppState('select_vocab_type');
    } else if (category === 'kana') {
      engineState.loadVocabData(lvl, 'random');
    } else {
      loadLevelData(lvl);
    }
  };

  const handleBack = async () => {
    if (isExiting) return;
    await triggerExitTransition();
    engineState.navigateBack();
  };

  return (
    <div className="max-w-[1440px] w-full mx-auto py-32 px-4 md:px-8 text-center relative z-10 font-light text-white/80 flex flex-col items-center">
      <SmoothFade delay={0.1} className="w-full flex justify-center mb-8">
        <ReturnButton onClick={handleBack} />
      </SmoothFade>

      <SmoothFade delay={0.1} className="flex flex-col items-center">
        <SmoothFade as="h1" delay={0.2} className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-bold mb-6 tracking-tight capitalize text-white">
          {lang === 'ja' ? (category === 'vocabulary' ? '単語' : category === 'grammar' ? '文法' : category === 'kanji' ? '漢字' : category === 'comprehension' ? '読解' : category === 'listening' ? '聴解' : category === 'random' ? 'ランダム' : category) : category}
        </SmoothFade>
        <p className="text-xl md:text-2xl font-medium opacity-60 mb-6 text-white">
          <RevealText text={lang === 'ja' ? '開始するレベルを選択してください' : 'Select a proficiency level to begin'} baseDelay={0.3} charDelay={0.02} />
        </p>
        <span className="text-xs tracking-wide px-4 py-1.5 rounded-full border border-white/15 bg-white/5 text-white/75 mb-12">
          {isGuest
            ? (lang === 'ja'
                ? 'デモモード：各レベル30問セットに制限中 — ログインで全問解放'
                : 'Demo Mode: Limited to 30-question set per level — Sign in to unlock all access')
            : (lang === 'ja'
                ? 'ライブモード：全問アクセス解放済み'
                : 'Live Mode: Full access unlocked')}
        </span>
      </SmoothFade>

      <SmoothFade delay={0.4} className="flex flex-wrap justify-center gap-5 w-full max-w-[1440px] mt-4">
        {['N1', 'N2', 'N3', 'N4', 'N5', 'SRS', category === 'random' ? 'Global' : 'Random'].map((lvl, index) => {
          const kanjiMap = { '1': '一', '2': '二', '3': '三', '4': '四', '5': '五' };
          const displayLvl = lang === 'ja'
            ? lvl.replace('N', 'Ｎ').replace('SRS', 'ＳＲＳ').replace(/[1-5]/g, s => kanjiMap[s] || s)
            : lvl;
          const metaCat = category === 'random' ? 'all' : category;
          const fullCount = lvl !== 'SRS' ? practiceMeta?.full_counts?.[`${metaCat}_${lvl}`] : null;
          return (
            <button
              key={lvl}
              onClick={() => handleLevelClick(lvl)}
              className="mb-module w-auto min-w-[175px] h-36 flex flex-col items-center justify-center group cursor-pointer transition-all px-6"
            >
              <span className={`text-3xl font-bold ${currentTheme.color} transition-colors tracking-tight whitespace-nowrap`}>
                <RevealText text={lvl === 'Global' && lang === 'ja' ? '全レベル' : lvl === 'Random' && lang === 'ja' ? 'ランダム' : displayLvl} baseDelay={0.5 + (index * 0.05)} />
              </span>
              <span className={`text-[11px] font-medium uppercase tracking-[0.2em] mt-2.5 ${currentTheme.color} opacity-80 group-hover:opacity-100 transition-colors whitespace-nowrap`}>
                <RevealText
                  text={
                    lvl === 'SRS'
                      ? (lang === 'ja' ? '間隔反復' : 'Spaced Rep')
                      : lvl === 'N1'
                      ? (lang === 'ja' ? '上級マスター' : 'Advanced Mastery')
                      : lvl === 'N2'
                      ? (lang === 'ja' ? '中上級' : 'Upper Intermediate')
                      : lvl === 'N3'
                      ? (lang === 'ja' ? '中級日本語' : 'Intermediate Japanese')
                      : lvl === 'N4'
                      ? (lang === 'ja' ? '初中級日本語' : 'Elementary Japanese')
                      : lvl === 'N5'
                      ? (lang === 'ja' ? '基礎日本語' : 'Basic Japanese')
                      : (lang === 'ja' ? 'N1〜N5 ミックス' : 'Mixed N1–N5')
                  }
                  baseDelay={0.5 + (index * 0.05)}
                />
              </span>
              {typeof fullCount === 'number' && fullCount > 0 && (
                <span className="text-[11px] tracking-wider text-white/55 mt-1.5 whitespace-nowrap">
                  {isGuest
                    ? `${fullCount.toLocaleString()} ${lang === 'ja' ? '問 · デモ30問' : 'total · 30 demo'}`
                    : `${fullCount.toLocaleString()} ${lang === 'ja' ? '問' : 'questions'}`}
                </span>
              )}
            </button>
          )
        })}
      </SmoothFade>
    </div>
  );
}
