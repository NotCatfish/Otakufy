import React from 'react';
import { VOCAB_TYPES_CONFIG, GRAMMAR_TYPES_CONFIG, LISTENING_TYPES_CONFIG } from '../config/quizConfig';
import ReturnButton from './ReturnButton';
import SmoothFade from '@/components/SmoothFade';
import RevealText from '@/components/RevealText';
import { useTransitionContext } from '@/context/TransitionContext';
import { useLanguage } from '@/context/LanguageContext';

export default function VocabTypeSelector({ category, currentTheme, engineState }) {
  const { lang } = useLanguage();
  const { level, setVocabType, setAppState, loadVocabData } = engineState;
  const { triggerExitTransition, isExiting } = useTransitionContext();

  const handleTypeClick = async (type) => {
    if (isExiting) return;
    await triggerExitTransition();
    setVocabType(type);
    if (category === 'vocabulary' || category === 'grammar' || category === 'listening') {
      loadVocabData(level, type);
    } else {
      setAppState('setup');
    }
  };

  const handleBack = async () => {
    if (isExiting) return;
    await triggerExitTransition();
    engineState.navigateBack();
  };

  const config = category === 'grammar' ? GRAMMAR_TYPES_CONFIG : category === 'listening' ? LISTENING_TYPES_CONFIG : VOCAB_TYPES_CONFIG;
  const types = Object.keys(config);

  return (
    <div className="max-w-[1440px] w-full mx-auto py-10 sm:py-24 md:py-32 px-4 md:px-8 text-center relative z-10 font-light text-white/80 flex flex-col items-center">
      <SmoothFade delay={0.1} className="w-full flex justify-center mb-5 sm:mb-8">
        <ReturnButton onClick={handleBack} />
      </SmoothFade>

      <SmoothFade delay={0.1} className="flex flex-col items-center">
        <h1 className="text-4xl sm:text-6xl md:text-7xl font-bold mb-4 sm:mb-6 tracking-tight text-white">
          <RevealText text={level.replace('N', 'Ｎ')} baseDelay={0.1} />
        </h1>
        <p className="text-base sm:text-xl md:text-2xl font-medium opacity-60 mb-10 sm:mb-20 text-white">
          <RevealText text={lang === 'ja' ? '学習形式を選択してください' : 'Select study format'} baseDelay={0.1} charDelay={0.02} />
        </p>
      </SmoothFade>

      <SmoothFade delay={0.1} className="flex flex-wrap justify-center gap-4 sm:gap-5 w-full max-w-[1440px] mt-4 sm:mt-12">
        {types.map((type, index) => (
          <button
            key={type}
            onClick={() => handleTypeClick(type)}
            className="mb-module mb-module-themed w-full max-w-[280px] sm:w-[260px] h-32 flex flex-col items-center justify-center group cursor-pointer transition-all px-4"
          >
            <span className={`text-xl md:text-2xl font-bold ${currentTheme.color} transition-colors tracking-tight mt-4 whitespace-normal text-center`}>
              <RevealText text={lang === 'ja' ? config[type].ja : config[type].en} baseDelay={0.1 + (index * 0.02)} />
            </span>
            <span className={`text-[10px] font-medium uppercase tracking-[0.2em] mt-3 ${currentTheme.color} opacity-80 group-hover:opacity-100 transition-colors whitespace-nowrap`}>
              <RevealText text={lang === 'ja' ? config[type].en : config[type].ja} baseDelay={0.1 + (index * 0.02)} />
            </span>
          </button>
        ))}
      </SmoothFade>
    </div>
  );
}
