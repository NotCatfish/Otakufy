import localforage from 'localforage';
import { supabase } from '../../auth/frontend/supabaseClient';
import { fetchWithGuestPass } from '../../../lib/guestPassClient';

export const DECK_CACHE_VERSION = 'v22';
export const JLPT_LEVELS = ['N1', 'N2', 'N3', 'N4', 'N5'];

export async function getAuthHeaders(extra = {}) {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
  } catch {
    return { ...extra };
  }
}

export const VOCAB_TYPE_MAP = {
  reading: 'kanji_reading',
  orthography: 'kanji_writing',
  context: 'fill_in_the_blank',
  paraphrase: 'paraphrase',
  usage: 'usage',
  scramble: 'scramble',
};

export function getDbVocabType(typeId) {
  return VOCAB_TYPE_MAP[typeId] || typeId;
}

export function buildDeckCacheKey(category, selectedLevel, typeId = null) {
  if (category === 'random') {
    return `otakufy_cache_random_${DECK_CACHE_VERSION}_${selectedLevel}`;
  }
  if (category === 'listening' && typeId && typeId !== 'random') {
    return `otakufy_cache_listening_${DECK_CACHE_VERSION}_${selectedLevel}_${typeId}`;
  }
  if (category === 'kanji' || category === 'kana' || category === 'comprehension' || category === 'listening') {
    return `otakufy_cache_${category}_${DECK_CACHE_VERSION}_${selectedLevel}`;
  }
  return `otakufy_cache_${category}_${DECK_CACHE_VERSION}_${selectedLevel}_${typeId}`;
}

export function buildSaveKey(category, selectedLevel, typeId = null) {
  if (category === 'listening' && typeId && typeId !== 'random') {
    return `listening_${selectedLevel}_${typeId}`;
  }
  if (category === 'random' || category === 'kanji' || category === 'kana' || category === 'comprehension' || category === 'listening') {
    return `${category}_${selectedLevel}`;
  }
  return `${category}_${selectedLevel}_${typeId}`;
}

const PRACTICE_META_TTL_MS = 5 * 60 * 1000;
const _metaCache = new Map();
const _metaInFlight = new Map();

export async function fetchPracticeMeta({ category = null, level = null, subType = null } = {}) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (level) params.set('level', level);
  if (subType) params.set('sub_type', subType);
  const headers = await getAuthHeaders();
  const qs = params.toString();
  const authScope = headers.Authorization ? 'auth' : 'guest';
  const cacheKey = `${authScope}:${qs}`;

  const cached = _metaCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < PRACTICE_META_TTL_MS) {
    return cached.data;
  }
  const existing = _metaInFlight.get(cacheKey);
  if (existing) return existing;

  const reqPromise = (async () => {
    try {
      const res = await fetch(`/api/practice/meta${qs ? `?${qs}` : ''}`, { headers });
      if (!res.ok) throw new Error(`Practice meta error: ${res.status}`);
      const data = await res.json();
      _metaCache.set(cacheKey, { ts: Date.now(), data });
      return data;
    } finally {
      _metaInFlight.delete(cacheKey);
    }
  })();

  _metaInFlight.set(cacheKey, reqPromise);
  return reqPromise;
}

export async function startOrResumePracticeSession({ category, level, subType = null, amount = null, excludeIds = [] }) {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const fetcher = headers.Authorization ? fetch : fetchWithGuestPass;
  const res = await fetcher('/api/practice/session', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      category,
      level,
      sub_type: subType,
      amount,
      exclude_ids: Array.isArray(excludeIds) ? excludeIds.slice(0, 200) : [],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.detail?.message || data?.detail || `Practice session error (${res.status})`);
    err.status = res.status;
    err.detail = data?.detail;
    throw err;
  }
  return data;
}

export async function fetchCardsByIds(items = []) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const fetcher = headers.Authorization ? fetch : fetchWithGuestPass;
  const res = await fetcher('/api/practice/cards-by-ids', {
    method: 'POST',
    headers,
    body: JSON.stringify({ items: items.slice(0, 100) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.detail?.message || data?.detail || `Cards hydration error (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return Array.isArray(data?.cards) ? data.cards : [];
}

export async function advancePracticeBatch({ modeKey, completedIds }) {
  if (!modeKey || !completedIds || completedIds.length === 0) return null;
  return postAuthedPracticeJson('/api/practice/advance', { mode_key: modeKey, completed_ids: completedIds });
}

export async function switchPracticeBatch({ modeKey, amount = 100 }) {
  return postAuthedPracticeJson('/api/practice/switch', { mode_key: modeKey, amount });
}

export async function fetchSrsDueCards(category = null) {
  const data = await postAuthedPracticeJson('/api/practice/srs-due', { category: category || 'random' });
  return Array.isArray(data?.cards) ? data.cards : [];
}

async function postAuthedPracticeJson(endpoint, body, { keepalive = false } = {}) {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    keepalive,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.detail?.message || data?.detail || `Practice API error (${res.status})`);
    err.status = res.status;
    err.detail = data?.detail;
    throw err;
  }
  return data;
}

export async function gradePracticeAnswer(payload) {
  return postAuthedPracticeJson('/api/practice/grade', payload);
}

export async function revealPracticeCard(payload) {
  return postAuthedPracticeJson('/api/practice/reveal', payload);
}

export async function addCardsToSrs(items) {
  return postAuthedPracticeJson('/api/practice/srs-add', { items });
}

export async function completePracticeSession(payload) {
  return postAuthedPracticeJson('/api/practice/complete-session', payload);
}

export async function fetchKanjiWindow({ modeKey, itemIds }) {
  if (!modeKey || !Array.isArray(itemIds) || itemIds.length === 0) return {};
  const data = await postAuthedPracticeJson('/api/practice/kanji-window', {
    mode_key: modeKey,
    item_ids: itemIds.slice(0, 3).map(String),
  });
  return data?.answers && typeof data.answers === 'object' ? data.answers : {};
}

export async function submitKanjiBatch(payload, { keepalive = false } = {}) {
  return postAuthedPracticeJson('/api/practice/kanji-batch', payload, { keepalive });
}

export async function readDeckCache(cacheKey) {
  try {
    return await localforage.getItem(cacheKey);
  } catch (err) {
    console.warn('Cache read failed:', err);
    return null;
  }
}

export async function writeDeckCache(cacheKey, data) {
  try {
    await localforage.setItem(cacheKey, data);
  } catch (err) {
    console.warn('Cache write failed:', err);
  }
}
