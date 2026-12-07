import { supabase } from '../../auth/frontend/supabaseClient';
import ProfileRepository from '../../profile/repositories/ProfileRepository';
import { getTodayDateString } from '../../profile/utils/timeUtils';
import { completePracticeSession } from './deckCacheService';

function recordLocalDailyXP(userId, score) {
  try {
    const today = new Date().toISOString().split('T')[0];
    const localDailyAll = JSON.parse(localStorage.getItem('otakufy_daily_xp') || '{}');
    let myDaily = localDailyAll[userId];

    if (!myDaily && localDailyAll.date) {
      myDaily = { date: localDailyAll.date, xp: localDailyAll.xp };
      delete localDailyAll.date;
      delete localDailyAll.xp;
    } else if (!myDaily) {
      myDaily = { date: '', xp: 0 };
    }

    if (myDaily.date !== today) {
      myDaily.date = today;
      myDaily.xp = score;
    } else {
      myDaily.xp += score;
    }

    localDailyAll[userId] = myDaily;
    localStorage.setItem('otakufy_daily_xp', JSON.stringify(localDailyAll));
  } catch (e) {
    console.error('Error saving daily xp locally', e);
  }
}

export async function persistQuizCompletion({
  score,
  quizSessionId,
  category,
  queueLength,
}) {
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;

  if (!session?.user || score <= 0 || !quizSessionId) {
    return { xpSaved: true, leveledUpTo: null, unlockedBadges: null };
  }

  const today = getTodayDateString();
  const currentLevelData = await ProfileRepository.getById(session.user.id, 'level');
  const currentLevel = currentLevelData?.data?.level || 1;

  const result = await completePracticeSession({
    session_id: String(quizSessionId),
    category: category || '',
    assigned_date: today,
    queue_length: Math.max(1, Number(queueLength) || 1),
  });

  const awardedScore = Number(result?.verified_score ?? score);
  if (awardedScore > 0) {
    recordLocalDailyXP(session.user.id, awardedScore);
  }

  const newLevel = result?.new_level;
  const leveledUpTo = typeof newLevel === 'number' && newLevel > currentLevel ? newLevel : null;

  return { xpSaved: Boolean(result?.xp_saved ?? true), leveledUpTo, unlockedBadges: null };
}
