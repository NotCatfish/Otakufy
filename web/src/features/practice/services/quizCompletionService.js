import { supabase } from '../../auth/frontend/supabaseClient';
import PracticeRepository from '../repositories/PracticeRepository';
import ProfileRepository from '../../profile/repositories/ProfileRepository';
import QuestRepository from '../../quests/repositories/QuestRepository';
import { getTodayDateString } from '../../profile/utils/timeUtils';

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

async function syncDailyQuests({ userId, category, correctCount, maxStreak, queueLength }) {
  try {
    const today = getTodayDateString();
    const { data: activeQuests } = await QuestRepository.getActiveQuestsForProgress(userId, today);
    if (!activeQuests) return;

    const categoryQuestMap = {
      kanji: 'kanji_count',
      vocabulary: 'vocab_count',
      grammar: 'grammar_count',
      listening: 'listening_count',
    };

    const updates = [];
    for (const quest of activeQuests) {
      const type = quest.daily_quests_pool.quest_type;
      if (type === 'streak_count') {
        if (maxStreak > quest.current_progress) {
          updates.push(QuestRepository.updateProgress(quest.id, maxStreak));
        }
        continue;
      }

      let increment = 0;
      if (type === 'session_count') increment = 1;
      else if (type === 'total_count') increment = correctCount;
      else if (type === categoryQuestMap[category]) increment = correctCount;
      else if (type === 'perfect_session' && correctCount === queueLength) increment = 1;

      if (increment > 0) {
        updates.push(QuestRepository.updateProgress(quest.id, quest.current_progress + increment));
      }
    }
    if (updates.length > 0) {
      await Promise.all(updates);
    }
  } catch (questErr) {
    console.error('Failed to update quests:', questErr);
  }
}

export async function persistQuizCompletion({
  score,
  quizSessionId,
  category,
  correctCount,
  maxStreak,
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

  const { data: xpData, error: xpError } = await PracticeRepository.awardQuizXp(
    score,
    quizSessionId
  );
  if (xpError) throw xpError;

  let leveledUpTo = null;
  let unlockedBadges = null;

  if (xpData && xpData.length > 0) {
    const { new_level } = xpData[0];
    recordLocalDailyXP(session.user.id, score);

    const currentLevelData = await ProfileRepository.getById(session.user.id, 'level');
    const currentLevel = currentLevelData?.data?.level || 1;
    if (new_level > currentLevel) {
      leveledUpTo = new_level;
    }

    try {
      const { data: newBadges, error: badgeError } = await PracticeRepository.checkAndAwardBadges();
      if (badgeError) {
        console.warn('Badge Check Warning (Backend might not be fully implemented yet):', badgeError);
      }
      if (newBadges && newBadges.length > 0) {
        unlockedBadges = newBadges;
      }
    } catch (e) {
      console.warn('Failed to check badges', e);
    }
  }

  await syncDailyQuests({
    userId: session.user.id,
    category,
    correctCount,
    maxStreak,
    queueLength,
  });

  return { xpSaved: true, leveledUpTo, unlockedBadges };
}
