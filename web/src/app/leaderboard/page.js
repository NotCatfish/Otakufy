"use client";

import { useEffect, useState } from 'react';
import { supabase } from '@/features/auth/frontend/supabaseClient';
import Link from 'next/link';
import PageContainer from '../../components/PageContainer';
import DefaultAvatar from '@/features/profile/frontend/DefaultAvatar';
import { useLanguage } from '../../context/LanguageContext';
import Button from '../../components/ui/Button';
import SmoothFade from '../../components/SmoothFade';
import RevealText from '../../components/RevealText';
import { PageAnimationGate } from '@/context/PageAnimationContext';
import { PAGE_KEYS } from '@/config/pageKeys';
import JlptRankBadge from '../../components/JlptRankBadge';

export default function LeaderboardPage() {
  const { lang, t } = useLanguage();
  const [leaderboard, setLeaderboard] = useState([]);
  const [callerData, setCallerData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState(null);
  
  const [leaderboardMode, setLeaderboardMode] = useState('global');
  const [rankBy, setRankBy] = useState('xp');
  const [friendsLeaderboard, setFriendsLeaderboard] = useState([]);
  const [friendsCallerData, setFriendsCallerData] = useState(null);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [badgeLevel, setBadgeLevel] = useState('N1');
  const [badgeLeaderboard, setBadgeLeaderboard] = useState([]);
  const [badgeLoading, setBadgeLoading] = useState(false);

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
    const fetchLeaderboard = async () => {
      // Check sessionStorage for immediate stale-while-revalidate display
      try {
        const cached = sessionStorage.getItem('otakufy_leaderboard_cache');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Date.now() - parsed.timestamp < 300000) { // 5-minute freshness window
            setLeaderboard(parsed.leaderboard || []);
            if (parsed.callerData) setCallerData(parsed.callerData);
            setLoading(false);
          }
        }
      } catch (e) {
        console.warn('Session cache read failed:', e);
      }

      const { data: { session } } = await supabase.auth.getSession();
      setSession(session);

      if (session) {
        const { data } = await supabase.rpc('get_leaderboard_state', { caller_id: session.user.id });
        if (data) {
          setLeaderboard(data.top_50 || []);
          setCallerData(data.caller);
          try {
            sessionStorage.setItem('otakufy_leaderboard_cache', JSON.stringify({
              timestamp: Date.now(),
              leaderboard: data.top_50 || [],
              callerData: data.caller
            }));
          } catch (e) {}
        }
      } else {
        try {
          const res = await fetch('/api/leaderboard');
          if (res.ok) {
            const payload = await res.json();
            const rows = Array.isArray(payload?.leaderboard) ? payload.leaderboard : [];
            setLeaderboard(rows);
            try {
              sessionStorage.setItem('otakufy_leaderboard_cache', JSON.stringify({
                timestamp: Date.now(),
                leaderboard: rows,
                callerData: null
              }));
            } catch (e) {}
          }
        } catch (e) {
          console.warn('Public leaderboard fetch failed:', e);
        }
      }
      
      setLoading(false);
    };

    fetchLeaderboard();
  }, []);

  useEffect(() => {
    if (leaderboardMode === 'friends' && session) {
      const fetchFriendsLeaderboard = async () => {
        try {
          const cached = sessionStorage.getItem('otakufy_friends_leaderboard_cache');
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Date.now() - parsed.timestamp < 300000) {
              setFriendsLeaderboard(parsed.leaderboard || []);
              if (parsed.callerData) setFriendsCallerData(parsed.callerData);
              return;
            }
          }
        } catch(e) {}

        setFriendsLoading(true);
        const { data: friendsData } = await supabase.rpc('get_friends', { current_user_id: session.user.id });
        
        if (friendsData && friendsData.length > 0) {
          const friendIds = friendsData.map(f => f.id);
          const { data: friendProfiles } = await supabase
            .from('profiles')
            .select('id, username, avatar_url, xp, level, streak, last_active, privacy_setting, jlpt_rank')
            .in('id', friendIds);
            
          const { data: profile } = await supabase
            .from('profiles')
            .select('id, username, avatar_url, xp, level, streak, last_active, privacy_setting, jlpt_rank')
            .eq('id', session.user.id)
            .single();
          
          let allUsers = (friendProfiles || []).map((u) => {
            const ms = u.last_active ? Date.parse(u.last_active) : NaN;
            return {
              ...u,
              streak: Number.isFinite(ms) && Date.now() - ms <= 86400000 ? (u.streak || 0) : 0,
            };
          });
          if (profile && !allUsers.find(u => u.id === profile.id)) {
            const ms = profile.last_active ? Date.parse(profile.last_active) : NaN;
            allUsers.push({
              ...profile,
              streak: Number.isFinite(ms) && Date.now() - ms <= 86400000 ? (profile.streak || 0) : 0,
            });
          }
          
          // Filter out private users
          allUsers = allUsers.filter(u => u.privacy_setting !== 'private');
          
          allUsers.sort((a, b) => (b.xp || 0) - (a.xp || 0));
          const ranked = allUsers.map((u, i) => ({...u, rank: i + 1}));
          
          setFriendsLeaderboard(ranked);
          const caller = ranked.find(u => u.id === session.user.id);
          setFriendsCallerData(caller);
          
          try {
            sessionStorage.setItem('otakufy_friends_leaderboard_cache', JSON.stringify({
              timestamp: Date.now(),
              leaderboard: ranked,
              callerData: caller
            }));
          } catch(e) {}
        } else if (friendsData && friendsData.length === 0) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('id, username, avatar_url, xp, level, streak, last_active, privacy_setting, jlpt_rank')
            .eq('id', session.user.id)
            .single();
            
          let ranked = [];
          let caller = null;
          
          if (profile && profile.privacy_setting !== 'private') {
             const ms = profile.last_active ? Date.parse(profile.last_active) : NaN;
             ranked = [{
               ...profile,
               streak: Number.isFinite(ms) && Date.now() - ms <= 86400000 ? (profile.streak || 0) : 0,
               rank: 1,
             }];
             caller = ranked[0];
          }
          
          setFriendsLeaderboard(ranked);
          setFriendsCallerData(caller);
        }
        setFriendsLoading(false);
      };
      
      if (friendsLeaderboard.length === 0 && !friendsLoading) {
         fetchFriendsLeaderboard();
      }
    }
  }, [leaderboardMode, session]);

  useEffect(() => {
    if (rankBy !== 'badge') return;
    let active = true;
    const loadBadges = async () => {
      await Promise.resolve();
      if (!active) return;
      setBadgeLoading(true);
      try {
        const { data } = await supabase.rpc('get_badge_leaderboard', { target_level: badgeLevel });
        if (!active) return;
        const rows = Array.isArray(data)
          ? data.map((u, idx) => ({ ...u, rank: u.badge_serial || idx + 1 }))
          : [];
        setBadgeLeaderboard(rows);
      } finally {
        if (active) setBadgeLoading(false);
      }
    };
    loadBadges();
    return () => {
      active = false;
    };
  }, [rankBy, badgeLevel]);

  const friendIdSet = new Set((friendsLeaderboard || []).map((u) => u.id));
  const currentLeaderboard =
    rankBy === 'badge'
      ? leaderboardMode === 'friends'
        ? badgeLeaderboard.filter((u) => friendIdSet.has(u.id))
        : badgeLeaderboard
      : leaderboardMode === 'friends'
        ? friendsLeaderboard
        : leaderboard;
  const currentCaller =
    rankBy === 'badge'
      ? null
      : leaderboardMode === 'friends'
        ? friendsCallerData
        : callerData;
  const isListLoading =
    rankBy === 'badge' ? badgeLoading : leaderboardMode === 'friends' ? friendsLoading : loading;

  if (isListLoading) return (
    <PageContainer maxWidth="max-w-[1440px]" className="font-medium text-white">
      <header className="mb-20 pb-12 border-b border-[var(--strong-border)] text-center">
        <div className="h-10 w-64 skeleton-shimmer mx-auto mb-3"></div>
        <div className="h-4 w-48 skeleton-shimmer mx-auto"></div>
      </header>
      <div className="flex flex-col gap-3">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex items-center gap-6 p-4 rounded-xl border border-white/5 bg-white/[0.02]">
            <div className="w-8 h-4 skeleton-shimmer rounded"></div>
            <div className="w-12 h-12 skeleton-shimmer rounded-full"></div>
            <div className="flex-1 space-y-2">
              <div className="h-4 w-32 skeleton-shimmer rounded"></div>
              <div className="h-3 w-20 skeleton-shimmer rounded"></div>
            </div>
            <div className="h-6 w-16 skeleton-shimmer rounded"></div>
          </div>
        ))}
      </div>
    </PageContainer>
  );

  // Check if caller is already in the top to avoid rendering them twice
  const isCallerInTop = currentCaller && currentLeaderboard.some(u => u.id === currentCaller.id);
  const shouldRenderCallerAtBottom = currentCaller && !isCallerInTop;

  return (
    <PageAnimationGate pageKey={PAGE_KEYS.LEADERBOARD}>
    <PageContainer maxWidth="max-w-[1440px]" className="font-medium text-white">
      <SmoothFade as="header" delay={0.1} className="mb-8 md:mb-12 pb-8 md:pb-12 border-b border-[var(--strong-border)] text-center flex flex-col items-center">
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-white mb-6">
          <RevealText
            text={leaderboardMode === 'global' ? t("Global Leaderboard") : t("Friends Leaderboard")}
            baseDelay={0.2}
          />
        </h1>
        
        {session && (
          <div className="flex flex-wrap justify-center bg-[var(--card-bg)] border border-[var(--strong-border)] p-1 rounded-xl w-fit min-h-[46px] items-center gap-1">
            <Button 
              variant="ghost"
              active={leaderboardMode === 'global'}
              onClick={() => setLeaderboardMode('global')}
              className="px-6"
            >
              {t("Global")}
            </Button>
            <Button 
              variant="ghost"
              active={leaderboardMode === 'friends'}
              onClick={() => setLeaderboardMode('friends')}
              className="px-6"
            >
              {t("Friends")}
            </Button>
          </div>
        )}

        <p className="text-[14px] text-white/50 mt-6">
          {rankBy === 'badge'
            ? (lang === 'ja' ? `JLPT ${badgeLevel} バッジ獲得者（公開プロフィールのみ・取得順）` : `Verified JLPT ${badgeLevel} badge earners ordered 1st to latest. (Public profiles only)`)
            : leaderboardMode === 'global' 
              ? t("Top 50 learners ranked by XP. (Public profiles only)")
              : t("Ranked amongst your friends network.")}
        </p>
      </SmoothFade>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex bg-[var(--card-bg)] border border-[var(--strong-border)] p-1 rounded-xl items-center gap-1">
          <Button
            variant="ghost"
            active={rankBy === 'xp'}
            onClick={() => setRankBy('xp')}
            className="px-4 py-1.5 text-xs"
          >
            {lang === 'ja' ? '経験値' : 'XP'}
          </Button>
          <Button
            variant="ghost"
            active={rankBy === 'badge'}
            onClick={() => setRankBy('badge')}
            className="px-4 py-1.5 text-xs"
          >
            {lang === 'ja' ? 'バッジ' : 'Badge'}
          </Button>
        </div>

        {rankBy === 'badge' && (
          <div className="flex flex-wrap bg-[var(--card-bg)] border border-[var(--strong-border)] p-1 rounded-xl items-center gap-1">
            {['N5', 'N4', 'N3', 'N2', 'N1'].map((lvl) => (
              <Button
                key={lvl}
                variant="ghost"
                active={badgeLevel === lvl}
                onClick={() => setBadgeLevel(lvl)}
                className="px-3.5 py-1.5 text-xs font-bold"
              >
                {lvl}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-4">
        {currentLeaderboard.length === 0 ? (
          <div className="text-center py-20 text-white/30 uppercase tracking-widest text-[12px]">
            {rankBy === 'badge'
              ? (lang === 'ja' ? `JLPT ${badgeLevel} バッジ獲得者はまだいません。` : `No public JLPT ${badgeLevel} badge earners yet.`)
              : leaderboardMode === 'global' ? t("No public profiles found.") : t("No friends added yet.")}
          </div>
        ) : (
          currentLeaderboard.map((user, index) => (
            <SmoothFade delay={0.3 + (index * 0.05)} key={user.id}>
            <Link href={`/profile/${user.id}`} className={`group block ${session?.user?.id === user.id ? 'relative z-10 scale-[1.02]' : ''}`}>
              <div className="mb-module mb-module-themed flex items-center gap-3 md:gap-6 p-4 md:p-6 rounded-2xl transition-all">
                <div className={`w-8 md:w-12 text-center text-lg md:text-xl mb-mono shrink-0 ${session?.user?.id === user.id ? 'text-white font-semibold' : 'text-white/30 group-hover:text-white transition-colors'}`}>
                  #{user.rank || (index + 1)}
                </div>
                
                <div className="no-hover-invert w-10 h-10 md:w-12 md:h-12 rounded-full overflow-hidden shrink-0 flex items-center justify-center">
                  <DefaultAvatar src={user.avatar_url} name={user.username} seed={user.id} size={48} />
                </div>

                <div className="flex-1 flex flex-col justify-center min-w-0">
                  <h3 className="text-[14px] md:text-[16px] font-medium text-white flex items-center flex-wrap gap-2">
                    <span className="truncate block">{user.username || (lang === 'ja' ? '匿名' : t("Anonymous"))}</span>
                    {session?.user?.id === user.id && <span className="no-hover-invert text-[10px] uppercase tracking-widest bg-white text-black px-2 py-0.5 rounded font-semibold shrink-0">{t("You")}</span>}
                  </h3>
                  <div className="flex items-center flex-wrap gap-2 mt-1">
                    <p className="mb-label text-[11px] md:text-[12px]">{t("LEVEL")} {toKanji(user.level)}</p>
                    <JlptRankBadge rank={user.jlpt_rank} size="sm" />
                  </div>
                </div>

                <div className="flex flex-col items-end justify-center shrink-0">
                  {rankBy === 'badge' ? (
                    <>
                      <span className="text-[14px] md:text-[16px] mb-mono text-white font-semibold">
                        #{user.rank} / {user.total_earners || user.rank}
                      </span>
                      <span className="text-[10px] md:text-[11px] text-white/40 mt-1">
                        {toKanji(user.xp?.toLocaleString() || 0)} {lang === 'ja' ? '経験値' : 'XP'}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className={`text-[14px] md:text-[16px] mb-mono transition-colors ${session?.user?.id === user.id ? 'text-white font-semibold' : 'text-white/50 group-hover:text-white'}`}>{toKanji(user.xp?.toLocaleString() || 0)} {lang === 'ja' ? '経験値' : 'XP'}</span>
                      {user.streak > 0 && <span className="text-[10px] md:text-[11px] text-white/30 mt-1">{toKanji(user.streak)} {t("Day Login Streak")}</span>}
                    </>
                  )}
                </div>
              </div>
            </Link>
            </SmoothFade>
          ))
        )}

        {shouldRenderCallerAtBottom && (
          <SmoothFade delay={0.8} className="mt-12 pt-12 border-t border-dashed border-[var(--strong-border)] relative">
            <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-[var(--surface)] px-4 text-[10px] uppercase tracking-widest text-white/30 font-medium">
              {t("Your Current Rank")}
            </div>
            
            <Link href={`/profile/${currentCaller.id}`} className="group block relative z-10 sm:scale-[1.02]">
              <div className="mb-module mb-module-themed flex items-center gap-3 md:gap-6 p-4 md:p-6 rounded-2xl transition-all">
                <div className="w-8 md:w-12 text-center text-lg md:text-xl mb-mono text-white font-semibold shrink-0">
                  #{currentCaller.rank}
                </div>
                
                <div className="no-hover-invert w-10 h-10 md:w-12 md:h-12 rounded-full overflow-hidden shrink-0 flex items-center justify-center">
                  <DefaultAvatar src={currentCaller.avatar_url} name={currentCaller.username} seed={currentCaller.id} size={48} />
                </div>

                <div className="flex-1 flex flex-col justify-center min-w-0">
                  <h3 className="text-[14px] md:text-[16px] font-medium text-white flex items-center flex-wrap gap-2">
                    <span className="truncate block">{currentCaller.username || (lang === 'ja' ? '匿名' : t("Anonymous"))}</span>
                    <span className="no-hover-invert text-[10px] uppercase tracking-widest bg-white text-black px-2 py-0.5 rounded font-semibold shrink-0">{t("You")}</span>
                  </h3>
                  <div className="flex items-center flex-wrap gap-2 mt-1">
                    <p className="mb-label text-[11px] md:text-[12px]">{t("LEVEL")} {toKanji(currentCaller.level)}</p>
                    <JlptRankBadge rank={currentCaller.jlpt_rank} size="sm" />
                  </div>
                </div>

                <div className="flex flex-col items-end justify-center shrink-0">
                  <span className="text-[14px] md:text-[16px] mb-mono text-white font-semibold">{toKanji(currentCaller.xp?.toLocaleString() || 0)} {lang === 'ja' ? '経験値' : 'XP'}</span>
                  {currentCaller.streak > 0 && <span className="text-[10px] md:text-[11px] text-white/30 mt-1">{toKanji(currentCaller.streak)} {t("Day Login Streak")}</span>}
                </div>
              </div>
            </Link>
          </SmoothFade>
        )}
      </div>
    </PageContainer>
    </PageAnimationGate>
  );
}
