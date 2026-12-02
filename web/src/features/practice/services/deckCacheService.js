import localforage from 'localforage';
import { supabase } from '../../auth/frontend/supabaseClient';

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

export const CATEGORY_TABLE_MAP = {
  kanji: 'kanji_data',
  vocabulary: 'vocabulary_questions',
  grammar: 'grammar_questions',
  comprehension: 'comprehension_questions',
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
  if (category === 'kanji' || category === 'comprehension' || category === 'listening') {
    return `otakufy_cache_${category}_${DECK_CACHE_VERSION}_${selectedLevel}`;
  }
  return `otakufy_cache_${category}_${DECK_CACHE_VERSION}_${selectedLevel}_${typeId}`;
}

export function buildSaveKey(category, selectedLevel, typeId = null) {
  if (category === 'listening' && typeId && typeId !== 'random') {
    return `listening_${selectedLevel}_${typeId}`;
  }
  if (category === 'random' || category === 'kanji' || category === 'comprehension' || category === 'listening') {
    return `${category}_${selectedLevel}`;
  }
  return `${category}_${selectedLevel}_${typeId}`;
}

export async function fetchAllSupabaseRows(buildQuery) {
  const allData = [];
  let from = 0;
  const step = 1000;
  while (true) {
    const query = buildQuery();
    const { data, error } = await query.range(from, from + step - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    allData.push(...data);
    if (data.length < step) break;
    from += step;
  }
  return allData;
}

export async function fetchListeningQuestions(jlpt, qtype = null, throwOnError = false) {
  try {
    const params = new URLSearchParams();
    if (jlpt) params.set('level', jlpt);
    params.set('question_type', qtype || 'random');
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/listening/questions?${params.toString()}`, { headers });
    if (!res.ok) {
      if (throwOnError) throw new Error(`Listening API error: ${res.status}`);
      return [];
    }
    const rows = await res.json();
    const list = Array.isArray(rows) ? rows : [];
    return list.map((d) => ({ ...d, _source: 'listening' }));
  } catch (err) {
    if (throwOnError) throw err;
    console.warn('Listening questions fetch failed:', err);
    return [];
  }
}

export async function fetchPracticeMeta({ category = null, level = null, subType = null } = {}) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (level) params.set('level', level);
  if (subType) params.set('sub_type', subType);
  const headers = await getAuthHeaders();
  const qs = params.toString();
  const res = await fetch(`/api/practice/meta${qs ? `?${qs}` : ''}`, { headers });
  if (!res.ok) throw new Error(`Practice meta error: ${res.status}`);
  return res.json();
}

export async function startOrResumePracticeSession({ category, level, subType = null, amount = null }) {
  const headers = await getAuthHeaders();
  let res;
  if (!headers.Authorization) {
    const params = new URLSearchParams({
      category: category || 'kanji',
      level: level || 'N5',
    });
    if (subType) params.set('sub_type', subType);
    if (amount !== null && amount !== undefined) params.set('amount', String(amount));
    res = await fetch(`/api/practice/demo?${params.toString()}`, { headers });
  } else {
    res = await fetch('/api/practice/session', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, level, sub_type: subType, amount }),
    });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.detail?.message || data?.detail || `Practice session error (${res.status})`);
    err.status = res.status;
    err.detail = data?.detail;
    throw err;
  }
  return data;
}

export async function advancePracticeBatch({ modeKey, completedIds }) {
  if (!modeKey || !completedIds || completedIds.length === 0) return null;
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/practice/advance', {
    method: 'POST',
    headers,
    body: JSON.stringify({ mode_key: modeKey, completed_ids: completedIds }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.detail?.message || data?.detail || `Advance error (${res.status})`);
    err.status = res.status;
    err.detail = data?.detail;
    throw err;
  }
  return data;
}

export async function switchPracticeBatch({ modeKey, amount = 100 }) {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/practice/switch', {
    method: 'POST',
    headers,
    body: JSON.stringify({ mode_key: modeKey, amount }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.detail?.message || data?.detail || `Switch error (${res.status})`);
    err.status = res.status;
    err.detail = data?.detail;
    throw err;
  }
  return data;
}

export async function fetchDeckSource({ source, jlpt = 'Global', qtype = null }) {
  const session = await startOrResumePracticeSession({
    category: source,
    level: jlpt,
    subType: qtype,
    amount: null,
  });
  const rows = Array.isArray(session?.cards) ? session.cards : [];
  return rows.map((d) => ({ ...d, _source: d._source || source }));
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
