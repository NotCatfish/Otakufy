import { calculateLevelStats } from '../profile/utils/levelUtils.js';
import { getTodayDateString } from '../profile/utils/timeUtils.js';
import { validateAndSanitizeAvatarFile } from '../../lib/avatarSecurity.js';

export const GUEST_KEYS = {
  PROFILE: 'otakufy_guest_profile',
  PROGRESS: 'otakufy_guest_progress',
  QUESTS: 'otakufy_guest_quests',
  STUDY_STATS: 'otakufy_guest_study_stats',
  SRS: 'otakufy_guest_srs',
};

const QUESTION_XP_MAP = {
  N5: 1,
  N4: 2,
  N3: 3,
  N2: 4,
  N1: 5,
  HIRAGANA: 1,
  KATAKANA: 1,
  KANA: 1,
};

const VALID_STATS_CATEGORIES = new Set(['kana', 'kanji', 'vocabulary', 'grammar', 'comprehension', 'listening']);
const VALID_STATS_LEVELS = new Set(['Hiragana', 'Katakana', 'N5', 'N4', 'N3', 'N2', 'N1']);

const GUEST_QUEST_POOL = {
  easy: [
    { id: 'e_total_10', quest_type: 'total_count', target_amount: 10, xp_reward: 25, description: 'Answer 10 questions correctly' },
    { id: 'e_kanji_5', quest_type: 'kanji_count', target_amount: 5, xp_reward: 20, description: 'Clear 5 Kanji cards' },
    { id: 'e_vocab_5', quest_type: 'vocab_count', target_amount: 5, xp_reward: 20, description: 'Clear 5 Vocabulary cards' },
    { id: 'e_grammar_5', quest_type: 'grammar_count', target_amount: 5, xp_reward: 20, description: 'Clear 5 Grammar cards' },
    { id: 'e_listen_5', quest_type: 'listening_count', target_amount: 5, xp_reward: 25, description: 'Clear 5 Listening cards' },
    { id: 'e_streak_5', quest_type: 'streak_count', target_amount: 5, xp_reward: 25, description: 'Reach a 5-card answer streak' },
  ],
  medium: [
    { id: 'm_total_25', quest_type: 'total_count', target_amount: 25, xp_reward: 50, description: 'Answer 25 questions correctly' },
    { id: 'm_streak_10', quest_type: 'streak_count', target_amount: 10, xp_reward: 50, description: 'Reach a 10-card answer streak' },
    { id: 'm_session_1', quest_type: 'session_count', target_amount: 1, xp_reward: 40, description: 'Complete 1 study session' },
  ],
  hard: [
    { id: 'h_total_50', quest_type: 'total_count', target_amount: 50, xp_reward: 100, description: 'Answer 50 questions correctly' },
    { id: 'h_perfect_1', quest_type: 'perfect_session', target_amount: 1, xp_reward: 90, description: 'Finish a 5+ card session with zero mistakes' },
    { id: 'h_streak_15', quest_type: 'streak_count', target_amount: 15, xp_reward: 95, description: 'Reach a 15-card answer streak' },
  ],
};

// SRS intervals in days for SM-2 style progression (levels 0..9)
const SRS_INTERVAL_DAYS = [0, 0.5, 1, 2, 4, 7, 14, 30, 60, 120];
const MAX_LOCAL_AVATAR_DIM = 160;
const MAX_LOCAL_AVATAR_DATA_URL_BYTES = 80 * 1024;

function getStorage() {
  if (typeof globalThis === 'undefined' || !globalThis.localStorage) return null;
  return globalThis.localStorage;
}

function readJson(key, fallback) {
  const storage = getStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('otakufy_guest_updated', { detail: { key } }));
    }
    return true;
  } catch {
    return false;
  }
}

function getYesterdayDateString(todayStr) {
  const dt = new Date(`${todayStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

function pickRandom(items, count) {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

export function calculateGuestQuestionXp(card, category, fallbackLevel = 'N5') {
  const cat = String(category || card?._source || '').trim().toLowerCase();
  if (cat === 'kana') return 1;
  const rawLvl = String(card?.jlpt_level || fallbackLevel || 'N5').trim().toUpperCase();
  return QUESTION_XP_MAP[rawLvl] || 1;
}

export function getGuestProfile() {
  const saved = readJson(GUEST_KEYS.PROFILE, null);
  return {
    username: typeof saved?.username === 'string' && saved.username.trim() ? saved.username.trim() : 'Guest Learner',
    avatar_url: typeof saved?.avatar_url === 'string' && saved.avatar_url.startsWith('data:image/') ? saved.avatar_url : null,
    updated_at: saved?.updated_at || null,
  };
}

export function saveGuestProfile(patch = {}) {
  const current = getGuestProfile();
  const nextUsername =
    typeof patch.username === 'string'
      ? patch.username.trim().replace(/[<>]/g, '').slice(0, 20) || 'Guest Learner'
      : current.username;
  const nextAvatar =
    patch.avatar_url === null
      ? null
      : typeof patch.avatar_url === 'string' && patch.avatar_url.startsWith('data:image/')
        ? patch.avatar_url
        : current.avatar_url;
  const next = {
    username: nextUsername,
    avatar_url: nextAvatar,
    updated_at: new Date().toISOString(),
  };
  writeJson(GUEST_KEYS.PROFILE, next);
  return next;
}

export function removeGuestAvatar() {
  return saveGuestProfile({ avatar_url: null });
}

export async function saveGuestAvatarFile(file) {
  const { blob } = await validateAndSanitizeAvatarFile(file);
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    throw new Error('Browser image processing is unavailable.');
  }
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_LOCAL_AVATAR_DIM / Math.max(bitmap.width || 1, bitmap.height || 1));
  const width = Math.max(1, Math.round((bitmap.width || 1) * scale));
  const height = Math.max(1, Math.round((bitmap.height || 1) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  let dataUrl = canvas.toDataURL('image/webp', 0.8);
  if (!dataUrl.startsWith('data:image/webp') || dataUrl.length > MAX_LOCAL_AVATAR_DATA_URL_BYTES) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.72);
  }
  if (dataUrl.length > MAX_LOCAL_AVATAR_DATA_URL_BYTES) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.5);
  }
  if (dataUrl.length > MAX_LOCAL_AVATAR_DATA_URL_BYTES) {
    throw new Error('Security check: Resized avatar is too large for browser storage.');
  }
  return saveGuestProfile({ avatar_url: dataUrl });
}

export function getGuestProgress() {
  const today = getTodayDateString();
  const saved = readJson(GUEST_KEYS.PROGRESS, null);
  const xp = Math.max(0, Math.floor(Number(saved?.xp) || 0));
  const { calculatedLevel } = calculateLevelStats(xp);
  const dailyXpDate = saved?.daily_xp_date || null;
  const dailyXp = dailyXpDate === today ? Math.max(0, Math.floor(Number(saved?.daily_xp) || 0)) : 0;
  const dailyQDate = saved?.daily_questions_date || null;
  const dailyQCount = dailyQDate === today ? Math.max(0, Math.floor(Number(saved?.daily_questions_count) || 0)) : 0;
  const lastActiveDate = saved?.last_active_date || null;
  const lastActiveAt = saved?.last_active_at || null;
  const lastActiveMs = lastActiveAt
    ? Date.parse(lastActiveAt)
    : (lastActiveDate ? Date.parse(`${lastActiveDate}T00:00:00Z`) : NaN);
  const rawStreak = Math.max(0, Math.floor(Number(saved?.streak) || 0));
  const streak = Number.isFinite(lastActiveMs) && Date.now() - lastActiveMs <= 86400000 ? rawStreak : 0;

  return {
    xp,
    level: calculatedLevel,
    daily_xp: dailyXp,
    daily_xp_date: dailyXpDate,
    daily_questions_count: dailyQCount,
    daily_questions_date: dailyQDate,
    streak,
    last_active_date: lastActiveDate,
    last_active_at: lastActiveAt,
  };
}

export function getOrAssignGuestDailyQuests(dateStr = null) {
  const today = dateStr || getTodayDateString();
  const saved = readJson(GUEST_KEYS.QUESTS, null);
  if (saved && saved.date === today && Array.isArray(saved.quests) && saved.quests.length > 0) {
    return saved.quests;
  }

  const chosen = [
    ...pickRandom(GUEST_QUEST_POOL.easy, 2),
    ...pickRandom(GUEST_QUEST_POOL.medium, 1),
    ...pickRandom(GUEST_QUEST_POOL.hard, 1),
  ].map((q) => ({
    id: `guest_${today}_${q.id}`,
    assigned_date: today,
    current_progress: 0,
    is_completed: false,
    is_claimed: false,
    daily_quests_pool: {
      quest_type: q.quest_type,
      target_amount: q.target_amount,
      xp_reward: q.xp_reward,
      description: q.description,
    },
  }));

  writeJson(GUEST_KEYS.QUESTS, { date: today, quests: chosen });
  return chosen;
}

function applyGuestQuestBonusXp(progress, bonusXp, today) {
  if (!bonusXp || bonusXp <= 0) return progress;
  const nextXp = progress.xp + bonusXp;
  const { calculatedLevel } = calculateLevelStats(nextXp);
  const nextDailyXp = progress.daily_xp_date === today ? progress.daily_xp + bonusXp : bonusXp;
  return {
    ...progress,
    xp: nextXp,
    level: calculatedLevel,
    daily_xp: nextDailyXp,
    daily_xp_date: today,
  };
}

function updateGuestQuestsForCorrect({ category, currentStreak, today, progress }) {
  const quests = getOrAssignGuestDailyQuests(today);
  const catMap = {
    kanji: 'kanji_count',
    vocabulary: 'vocab_count',
    grammar: 'grammar_count',
    listening: 'listening_count',
  };
  const catType = catMap[String(category || '').toLowerCase()] || null;
  let bonusXp = 0;

  const updated = quests.map((q) => {
    if (q.is_claimed) return q;
    const pool = q.daily_quests_pool || {};
    let nextProg = q.current_progress || 0;
    if (pool.quest_type === 'streak_count') {
      if (currentStreak > nextProg) nextProg = currentStreak;
    } else if (pool.quest_type === 'total_count') {
      nextProg += 1;
    } else if (catType && pool.quest_type === catType) {
      nextProg += 1;
    }
    const isComplete = nextProg >= (pool.target_amount || 1);
    let isClaimed = q.is_claimed;
    if (isComplete && !isClaimed) {
      isClaimed = true;
      bonusXp += Number(pool.xp_reward) || 0;
    }
    return {
      ...q,
      current_progress: nextProg,
      is_completed: isComplete,
      is_claimed: isClaimed,
    };
  });

  writeJson(GUEST_KEYS.QUESTS, { date: today, quests: updated });
  return applyGuestQuestBonusXp(progress, bonusXp, today);
}

export function getGuestStudyStats() {
  const raw = readJson(GUEST_KEYS.STUDY_STATS, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

function recordGuestStudyStat(category, jlptLevel, isCorrect) {
  const cat = String(category || '').trim().toLowerCase();
  const lvl = String(jlptLevel || 'N5').trim();
  const normLvl =
    lvl.toLowerCase() === 'hiragana'
      ? 'Hiragana'
      : lvl.toLowerCase() === 'katakana'
        ? 'Katakana'
        : lvl.toUpperCase();
  if (!VALID_STATS_CATEGORIES.has(cat) || !VALID_STATS_LEVELS.has(normLvl)) return;

  const stats = getGuestStudyStats();
  if (!stats[cat] || typeof stats[cat] !== 'object') stats[cat] = {};
  const prev = stats[cat][normLvl] || { attempts: 0, correct: 0, accuracy: 0 };
  const attempts = Number(prev.attempts || 0) + 1;
  const correct = Number(prev.correct || 0) + (isCorrect ? 1 : 0);
  stats[cat][normLvl] = {
    attempts,
    correct,
    accuracy: attempts > 0 ? Math.round((correct * 1000) / attempts) / 10 : 0,
  };
  writeJson(GUEST_KEYS.STUDY_STATS, stats);
}

export function recordGuestCardResult({
  category,
  jlptLevel = 'N5',
  isCorrect = false,
  currentStreak = 0,
  awardXp = true,
  card = null,
}) {
  const today = getTodayDateString();
  const yesterday = getYesterdayDateString(today);
  const current = getGuestProgress();
  const prevLevel = current.level;

  const earnedXp = isCorrect && awardXp ? calculateGuestQuestionXp(card || { jlpt_level: jlptLevel }, category, jlptLevel) : 0;
  const nextDailyQ = current.daily_questions_date === today ? current.daily_questions_count + 1 : 1;
  const nextDailyXp = current.daily_xp_date === today ? current.daily_xp + earnedXp : earnedXp;
  const nextXp = current.xp + earnedXp;
  const { calculatedLevel } = calculateLevelStats(nextXp);

  let nextStreak = current.streak;
  let nextLastActive = current.last_active_date;
  let nextLastActiveAt = current.last_active_at;
  if (nextDailyQ >= 5) {
    const prevMs = current.last_active_at
      ? Date.parse(current.last_active_at)
      : (current.last_active_date ? Date.parse(`${current.last_active_date}T00:00:00Z`) : NaN);
    const within24h = Number.isFinite(prevMs) && Date.now() - prevMs <= 86400000;
    if (!within24h) {
      nextStreak = 1;
    } else if (current.last_active_date === today) {
      nextStreak = Math.max(current.streak, 1);
    } else {
      nextStreak = current.streak + 1;
    }
    nextLastActive = today;
    nextLastActiveAt = new Date().toISOString();
  }

  let nextProgress = {
    xp: nextXp,
    level: calculatedLevel,
    daily_xp: nextDailyXp,
    daily_xp_date: today,
    daily_questions_count: nextDailyQ,
    daily_questions_date: today,
    streak: nextStreak,
    last_active_date: nextLastActive,
    last_active_at: nextLastActiveAt,
  };

  recordGuestStudyStat(category, card?.jlpt_level || jlptLevel, isCorrect);

  if (isCorrect) {
    nextProgress = updateGuestQuestsForCorrect({
      category,
      currentStreak,
      today,
      progress: nextProgress,
    });
  }

  writeJson(GUEST_KEYS.PROGRESS, nextProgress);

  return {
    earnedXp,
    progress: nextProgress,
    leveledUpTo: nextProgress.level > prevLevel ? nextProgress.level : null,
  };
}

export function recordGuestSessionComplete({ queueLength = 0, correctCount = 0, hadFailure = false }) {
  const today = getTodayDateString();
  const current = getGuestProgress();
  const prevLevel = current.level;
  const quests = getOrAssignGuestDailyQuests(today);
  let bonusXp = 0;

  const updated = quests.map((q) => {
    if (q.is_claimed) return q;
    const pool = q.daily_quests_pool || {};
    let nextProg = q.current_progress || 0;
    if (pool.quest_type === 'session_count' && queueLength > 0) {
      nextProg += 1;
    } else if (pool.quest_type === 'perfect_session' && !hadFailure && queueLength >= 5 && correctCount >= queueLength) {
      nextProg += 1;
    }
    const isComplete = nextProg >= (pool.target_amount || 1);
    let isClaimed = q.is_claimed;
    if (isComplete && !isClaimed) {
      isClaimed = true;
      bonusXp += Number(pool.xp_reward) || 0;
    }
    return {
      ...q,
      current_progress: nextProg,
      is_completed: isComplete,
      is_claimed: isClaimed,
    };
  });

  writeJson(GUEST_KEYS.QUESTS, { date: today, quests: updated });
  const nextProgress = applyGuestQuestBonusXp(current, bonusXp, today);
  if (bonusXp > 0) {
    writeJson(GUEST_KEYS.PROGRESS, nextProgress);
  }
  return {
    bonusXp,
    progress: nextProgress,
    leveledUpTo: nextProgress.level > prevLevel ? nextProgress.level : null,
  };
}

function readGuestSrsMap() {
  const raw = readJson(GUEST_KEYS.SRS, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

export function addGuestSrsItems(items = []) {
  const map = readGuestSrsMap();
  const nowIso = new Date().toISOString();
  let added = 0;
  for (const item of items) {
    const itemId = String(item?.item_id || '').trim();
    const category = String(item?.category || 'kanji').trim().toLowerCase();
    if (!itemId) continue;
    const key = `${category}:${itemId}`;
    if (!map[key]) {
      added += 1;
    }
    map[key] = {
      item_id: itemId,
      category,
      level: String(item?.level || 'N5-N1'),
      srs_level: map[key]?.srs_level ?? 0,
      attempts: map[key]?.attempts ?? 0,
      correct_attempts: map[key]?.correct_attempts ?? 0,
      points: 0,
      is_completed: false,
      next_review_at: nowIso,
      added_at: map[key]?.added_at || nowIso,
    };
  }
  writeJson(GUEST_KEYS.SRS, map);
  return added;
}

export function getGuestDueSrsItems(category = null, limit = 100) {
  const map = readGuestSrsMap();
  const nowMs = Date.now();
  const filterCat = category && !['all', 'random'].includes(String(category).toLowerCase())
    ? String(category).toLowerCase()
    : null;

  return Object.values(map)
    .filter((entry) => {
      if (!entry || !entry.item_id) return false;
      if (filterCat && String(entry.category || '').toLowerCase() !== filterCat) return false;
      if (entry.is_completed) return false;
      const dueMs = entry.next_review_at ? Date.parse(entry.next_review_at) : 0;
      return !Number.isFinite(dueMs) || dueMs <= nowMs;
    })
    .slice(0, Math.max(1, Math.min(limit, 100)));
}

export function recordGuestSrsAttempt(category, itemId, isCorrect, isReveal = false) {
  const map = readGuestSrsMap();
  const normCat = String(category || 'kanji').trim().toLowerCase();
  const rawId = String(itemId || '').trim();
  const key = `${normCat}:${rawId}`;
  const entry = map[key];
  if (!entry) {
    return { passed_srs: Boolean(isCorrect && !isReveal) };
  }

  const attempts = (Number(entry.attempts) || 0) + 1;
  const correctAttempts = (Number(entry.correct_attempts) || 0) + (isCorrect && !isReveal ? 1 : 0);
  const prevPoints = Math.max(0, Number(entry.points) || 0);
  const nextPoints = isCorrect && !isReveal ? prevPoints + 1 : Math.max(0, prevPoints - 1);
  const passed = !isReveal && ((attempts === 1 && isCorrect) || nextPoints >= 4);

  const prevLvl = Math.max(0, Math.min(SRS_INTERVAL_DAYS.length - 1, Number(entry.srs_level) || 0));
  const nextLvl = passed
    ? Math.min(SRS_INTERVAL_DAYS.length - 1, prevLvl + 1)
    : isCorrect && !isReveal
      ? prevLvl
      : Math.max(0, prevLvl - 2);
  const intervalDays = passed ? SRS_INTERVAL_DAYS[nextLvl] || 1 : 0;
  const nextReviewMs = Date.now() + intervalDays * 86400 * 1000;

  map[key] = {
    ...entry,
    attempts,
    correct_attempts: correctAttempts,
    points: passed ? 0 : nextPoints,
    srs_level: nextLvl,
    is_completed: passed,
    next_review_at: new Date(nextReviewMs).toISOString(),
  };
  writeJson(GUEST_KEYS.SRS, map);
  return { passed_srs: passed };
}
