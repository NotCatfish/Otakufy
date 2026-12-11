"use client";

import { useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import TransitionLink from '@/components/TransitionLink';
import { triggerAppPreload } from '@/lib/routePreload';
import { Play, BookA, BookOpenText, Headphones, Shuffle } from 'lucide-react';
import DailyObjectives from '@/features/quests/frontend/DailyObjectives';
import { prefetchCategory } from '@/features/practice/utils/prefetchCategory';
import { fetchPracticeMeta } from '@/features/practice/services/deckCacheService';
import { calculateLevelStats, getAutoJlptLevel } from '@/features/profile/utils/levelUtils';
import PageContainer from './PageContainer';
import RevealText from './RevealText';
import SmoothFade from './SmoothFade';
import JlptRankBadge from './JlptRankBadge';

import { supabase } from '@/features/auth/frontend/supabaseClient';
import { useLanguage } from '@/context/LanguageContext';
import { SETTINGS_KEYS, getSetting } from '@/features/profile/utils/settingsUtils';
import { getTodayDateString } from '@/features/profile/utils/timeUtils';
import { useIsMounted } from '@/hooks/useIsMounted';
import { PageAnimationGate } from '@/context/PageAnimationContext';
import { PAGE_KEYS } from '@/config/pageKeys';

function subscribeStorage(callback) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('storage', callback);
  return () => window.removeEventListener('storage', callback);
}

export default function DashboardClient({ initialProfile }) {
  const router = useRouter();
  const { lang, t } = useLanguage();
  const [profile, setProfile] = useState(initialProfile || null);
  const [streakYesterdayUtc] = useState(() => new Date(Date.now() - 86400000).toISOString().slice(0, 10));
  const [authResolved, setAuthResolved] = useState(Boolean(initialProfile?.id));
  const mounted = useIsMounted();
  const [dailyXp, setDailyXp] = useState(0);
  const xpGoal = useSyncExternalStore(
    subscribeStorage,
    () => getSetting(SETTINGS_KEYS.XP_GOAL, 500),
    () => 500
  );
  const [practiceMeta, setPracticeMeta] = useState(null);

  useEffect(() => {
    fetchPracticeMeta()
      .then((meta) => setPracticeMeta(meta))
      .catch(() => {});
  }, []);

  const toKanji = (str) => {
    if (lang !== 'ja') return str;
    const numToKanji = (numStr) => {
      const kanjiDigits = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
      const positions = ['', '十', '百', '千'];
      const bigPositions = ['', '万', '億', '兆'];
      let num = parseInt(numStr.replace(/,/g, ''), 10);
      if (isNaN(num)) return numStr;
      if (num === 0) return '〇';
      let result = '';
      let bigPosIndex = 0;
      while (num > 0) {
        let part = num % 10000;
        let partStr = '';
        if (part > 0) {
          let posIndex = 0;
          while (part > 0) {
            let digit = part % 10;
            if (digit > 0) {
              let digitStr = kanjiDigits[digit];
              if (digit === 1 && posIndex > 0 && posIndex < 3) digitStr = ''; 
              if (digit === 1 && posIndex === 3) digitStr = ''; 
              partStr = digitStr + positions[posIndex] + partStr;
            }
            part = Math.floor(part / 10);
            posIndex++;
          }
          result = partStr + bigPositions[bigPosIndex] + result;
        }
        num = Math.floor(num / 10000);
        bigPosIndex++;
      }
      return result;
    };
    return String(str).replace(/[0-9,]+/g, (match) => {
      if (match === ',') return match;
      return numToKanji(match);
    });
  };

  useEffect(() => {
    let active = true;
    if (!initialProfile?.id) {
      const fetchProfile = async () => {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user && active) {
            const { data } = await supabase.from('profiles').select('*').eq('id', session.user.id).single();
            if (active) {
              setProfile(data || { id: session.user.id });
            }
          }
        } finally {
          if (active) setAuthResolved(true);
        }
      };
      fetchProfile();
    }

    return () => {
      active = false;
    };
  }, [initialProfile?.id]);

  const { calculatedLevel, currentLevelXp, xpForNext, xpPercent, totalXp } = calculateLevelStats(profile?.xp || 0);
  const autoJlptLevel = getAutoJlptLevel(calculatedLevel);

  useEffect(() => {
      window.history.pushState({ isRoot: true }, "", window.location.href);
      const handlePopState = () => window.history.pushState({ isRoot: true }, "", window.location.href);
      const handleEsc = (e) => { if (e.key === 'Escape') e.preventDefault(); };
      window.addEventListener('popstate', handlePopState);
      window.addEventListener('keydown', handleEsc);
      
      // Aggressively prefetch all core decks & app routes/data so navigation feels instant
      triggerAppPreload(router, profile?.id);
      setTimeout(() => {
          Promise.all([
              prefetchCategory('kanji'),
              prefetchCategory('vocabulary'),
              prefetchCategory('grammar')
          ]).catch(e => console.error("Background prefetch failed:", e));
      }, 1000); // Small delay to prioritize initial render

      queueMicrotask(() => {
        try {
          if (profile?.id) {
            const todayUtc = new Date().toISOString().slice(0, 10);
            if (profile.daily_xp_date !== undefined && profile.daily_xp_date !== null) {
              setDailyXp(profile.daily_xp_date === todayUtc ? (Number(profile.daily_xp) || 0) : 0);
              return;
            }
            const localDailyStr = localStorage.getItem('otakufy_daily_xp');
            if (localDailyStr) {
              try {
                const allXp = JSON.parse(localDailyStr);
                const today = getTodayDateString();

                let myXp = allXp[profile.id];

                // Handle migration from old format
                if (!myXp && allXp.date === today) {
                  myXp = { date: allXp.date, xp: allXp.xp };
                }

                if (myXp && myXp.date === today) {
                  setDailyXp(myXp.xp);
                } else {
                  setDailyXp(0);
                }
              } catch(e) {}
            }
          }
        } catch(e) {}
      });

      return () => {
          window.removeEventListener('popstate', handlePopState);
          window.removeEventListener('keydown', handleEsc);
      };
  }, [profile]);

  if (!mounted) return null;

  return (
    <PageAnimationGate pageKey={PAGE_KEYS.DASHBOARD}>
    <PageContainer >
        
        <SmoothFade as="header" delay={0.2}  className="flex flex-col md:flex-row items-center md:items-end text-center md:text-left justify-between gap-8 pb-10 mb-10 border-b border-[var(--divider)]">
          <div className="space-y-4 w-full md:w-auto flex flex-col items-center md:items-start">
            <h1 className="text-3xl md:text-5xl lg:text-6xl font-semibold tracking-tight">
              <RevealText text={t("Welcome back.")} baseDelay={0.4}  />
            </h1>
            <p className="text-base md:text-[21px] text-[var(--muted-text)]">
              <RevealText text={t("\"Continue your path to fluency.\"")} baseDelay={0.6} charDelay={0.03}  />
            </p>
            <div className="flex flex-wrap justify-center md:justify-start items-center gap-1.5 md:gap-4 pt-1 w-full max-w-[320px] md:max-w-none mx-auto md:mx-0">
              <SmoothFade 
                delay={0.8}
                className={`inline-flex items-center px-3.5 py-1.5 rounded-full bg-[var(--badge-streak-bg)] border border-[var(--badge-streak-border)] text-[var(--badge-streak-text)] font-medium text-[14px]`}
              >
                <span>{`${toKanji(
                  profile?.last_active &&
                    new Date(profile.last_active).toISOString().slice(0, 10) < streakYesterdayUtc
                    ? 0
                    : profile?.streak || 0
                )} ${t("Day Login Streak")}`}</span>
              </SmoothFade>
              <SmoothFade 
                delay={0.85}
                className={`inline-flex items-center px-3.5 py-1.5 rounded-full bg-[var(--badge-xp-bg)] border border-[var(--badge-xp-border)] text-[var(--badge-xp-text)] font-medium text-[14px] mb-mono`}
              >
                <span>{`${toKanji(totalXp.toLocaleString())} ${t("Total XP")}`}</span>
              </SmoothFade>
              
              {(() => {
                const isGoalReached = dailyXp >= xpGoal;
                return (
                  <SmoothFade 
                    delay={0.9}
                    className={`inline-flex items-center px-3.5 py-1.5 rounded-full bg-[var(--badge-xp-bg)] border border-[var(--badge-xp-border)] text-[var(--badge-xp-text)] font-medium text-[14px] mb-mono transition-all duration-500 ${isGoalReached ? 'shadow-[0_0_15px_rgba(var(--theme-rgb),0.4)]' : ''}`}
                  >
                    <span>{`${toKanji(dailyXp.toLocaleString())} ${t("Daily XP Gained")}`}</span>
                  </SmoothFade>
                );
              })()}
              {authResolved && profile?.id && (
                <SmoothFade delay={0.95}>
                  <JlptRankBadge rank={profile?.jlpt_rank} />
                </SmoothFade>
              )}
            </div>
          </div>
          
          <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
              <svg className="w-36 h-36 -rotate-90 relative z-10" viewBox="0 0 100 100">
                <defs>
                  <linearGradient id="ring-gradient" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="200" y2="0">
                    <stop offset="0%" stopColor="#FF2D6A" />
                    <stop offset="12.5%" stopColor="#3B82F6" />
                    <stop offset="25%" stopColor="#10B981" />
                    <stop offset="37.5%" stopColor="#F59E0B" />
                    <stop offset="50%" stopColor="#FF2D6A" />
                    <stop offset="62.5%" stopColor="#3B82F6" />
                    <stop offset="75%" stopColor="#10B981" />
                    <stop offset="87.5%" stopColor="#F59E0B" />
                    <stop offset="100%" stopColor="#FF2D6A" />
                    
                    <animateTransform 
                      attributeName="gradientTransform" 
                      type="translate" 
                      values="0,0; -100,0"
                      dur="4s" 
                      repeatCount="indefinite" 
                    />
                  </linearGradient>
                </defs>
                <circle cx="50" cy="50" r="46" fill="var(--background)" strokeWidth="3" className="stroke-[var(--ring-track)]" />
                <circle 
                  cx="50" 
                  cy="50" 
                  r="46" 
                  fill="none" 
                  strokeWidth="3" 
                  strokeLinecap="round" 
                  strokeDasharray="289" 
                  strokeDashoffset={289 - (289 * (xpPercent / 100))}
                  stroke="url(#ring-gradient)"
                  style={{
                    filter: `drop-shadow(0 0 ${4 + (xpPercent / 100) * 8}px rgba(255, 154, 158, ${0.3 + (xpPercent / 100) * 0.5}))`
                  }}
                  className="transition-all duration-[1333ms] ease-out" 
                />
              </svg>
              
              <div className="absolute z-10 text-center flex flex-col items-center justify-center drop-shadow-none">
                <div className="text-[33px] font-semibold leading-none tnum text-[var(--foreground)] mb-0.5">
                  <RevealText text={toKanji(calculatedLevel)} baseDelay={1.0}  />
                </div>
                <div className="text-[10px] text-[var(--muted-text)] tracking-[0.16em] uppercase mb-1">
                  <RevealText text={t("LEVEL")} baseDelay={1.2}  />
                </div>
                <div className="text-[12px] text-[var(--foreground)] mb-mono tnum">
                  <RevealText text={`${toKanji(currentLevelXp)}`} baseDelay={1.4}  />
                  <span className="opacity-50">
                    <RevealText text={` / ${toKanji(xpForNext)}`} baseDelay={1.4}  />
                  </span>
                </div>
              </div>
          </div>
        </SmoothFade>

        {/* Mock Exam Banner */}
        <SmoothFade as="section" delay={1.6} className="mb-8 md:mb-16">
          <div className="mb-card mb-card-static rounded-2xl p-4 sm:p-6 md:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 md:gap-6">
            <div>
              <h2 className="text-lg sm:text-[22px] font-semibold text-[var(--foreground)] mb-1.5 sm:mb-2 tracking-wide">
                {lang === 'ja' ? 'JLPT 模擬試験' : 'JLPT Mock Exam'}
              </h2>
              <p className="text-[var(--muted-text)] text-sm sm:text-[16.5px] leading-relaxed max-w-2xl">
                {lang === 'ja'
                  ? 'N5〜N1対応・10,000通り以上の動的生成JLPT模擬試験（同じテストは二度と出題されません）。筆記と聴解の2部構成。'
                  : '10,000+ dynamically generated JLPT N5–N1 mock exams — no two tests are ever the same. Official 2-part Written & Listening format.'}
              </p>
            </div>
            <Link
              href="/mock-exam"
              className="inline-flex items-center justify-center w-full sm:w-auto px-6 sm:px-7 py-3 sm:py-3.5 rounded-full border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-xs uppercase tracking-[0.2em] font-bold transition-all shrink-0"
            >
              {lang === 'ja' ? '模擬試験へ' : 'Enter Mock Exam'}
            </Link>
          </div>
        </SmoothFade>

        {/* Quick Practice */}
        <SmoothFade as="section" delay={1.8} className="mb-8 md:mb-16">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 sm:mb-6">
            <h2 className="text-lg sm:text-[22px] font-semibold text-[var(--foreground)] tracking-wide">
              <RevealText text={t("study_modules")} baseDelay={2.0} />
            </h2>
            {authResolved && !profile?.id && (
              <span className="text-xs sm:text-[14px] tracking-wide px-3 sm:px-3.5 py-1 sm:py-1.5 rounded-full border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--muted-text)] self-start sm:self-auto">
                {lang === 'ja' ? 'デモモード：30問セット制限中（ログインで全問解放）' : 'Demo Mode: Limited to 30-question set — Sign in to unlock all access'}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4 md:gap-6">
            {[
              { text: "Kana", path: "kana", glyph: "あ" },
              { text: "Kanji", path: "kanji", glyph: "漢" },
              { text: "Vocabulary", path: "vocabulary", Icon: BookA },
              { text: "Grammar", path: "grammar", glyph: "文" },
              { text: "Reading", path: "comprehension", Icon: BookOpenText },
              { text: "Listening", path: "listening", Icon: Headphones },
              { text: "Random", path: "random", Icon: Shuffle }
            ].map((item, i) => {
              const ModuleIcon = item.Icon;
              return (
              <TransitionLink 
                href={`/practice/${item.path}`}
                key={i} 
                exitDurationMs={100}
                onMouseEnter={() => prefetchCategory(item.path)}
                className="mb-module mb-module-themed rounded-2xl py-5 sm:py-8 md:py-12 flex flex-col items-center justify-center gap-2 sm:gap-2.5 md:gap-3 cursor-pointer group transition-all px-3 text-center"
              >
                <SmoothFade delay={2.1 + (0.1 * i)} className="no-hover-invert w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-[var(--surface-hover)] border border-[var(--strong-border)] text-[var(--theme-text)] flex items-center justify-center group-hover:scale-105 transition-transform">
                  {ModuleIcon ? (
                    <ModuleIcon className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <span className="font-serif text-lg sm:text-xl font-bold leading-none select-none" aria-hidden="true">{item.glyph}</span>
                  )}
                </SmoothFade>
                <span className="text-base sm:text-[19px] font-bold text-[var(--heading-color)] group-hover:text-[var(--muted-text)] transition-colors">
                  <RevealText text={t(item.text)} baseDelay={2.2 + (0.1 * i)} />
                </span>
              </TransitionLink>
              );
            })}
          </div>
        </SmoothFade>

        <SmoothFade delay={2.6}  className="grid md:grid-cols-2 gap-5 sm:gap-8 md:gap-12">
          <DailyObjectives userId={profile?.id} isInitialLoad={true} />
          
          <section className="mb-card mb-card-static rounded-lg p-4 sm:p-6 flex flex-col justify-between">
            <div>
              <h2 className="text-lg sm:text-[22px] font-bold text-[var(--heading-color)] mb-3 sm:mb-5 tracking-wide">
                <RevealText text={t("smart_review")} baseDelay={2.8}  />
              </h2>
              <div className="flex flex-col gap-2">
                <span className="text-[var(--foreground)] font-medium text-sm sm:text-[16px]">
                  <RevealText text={t("Spaced Repetition")} baseDelay={3.0}  />
                </span>
                <SmoothFade as="p" delay={3.2} className="text-[var(--foreground)]/85 text-xs sm:text-[14.5px] leading-relaxed">
                  {t("Power through your due SRS reviews. The algorithm determines exactly what you need to study for optimal long-term retention. If your queue is empty, you'll automatically start a random") + " " + (lang === 'ja' ? toKanji(autoJlptLevel).replace('N', 'Ｎ') : autoJlptLevel) + " " + t("deck.")}
                </SmoothFade>
              </div>
            </div>
            <div className="mt-5 sm:mt-8">
              <SmoothFade delay={3.4} as={Link} href={`/practice/random?state=setup&level=SRS&fallback=${autoJlptLevel}`} className={`group inline-flex items-center justify-center w-full py-3.5 rounded-md border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-[14.5px] font-semibold transition-all`}>
                <Play className="w-4 h-4 mr-2 fill-current" />
                <RevealText text={t("Start SRS Review")} baseDelay={3.4}  />
              </SmoothFade>
            </div>
          </section>
        </SmoothFade>
    </PageContainer>
  </PageAnimationGate>
  );
}
