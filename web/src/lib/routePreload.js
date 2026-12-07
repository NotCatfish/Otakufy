import { supabase } from '@/features/auth/frontend/supabaseClient';
import SuggestionRepository from '@/features/suggestions/repositories/SuggestionRepository';

const CACHE_TTL_MS = 300_000;
const PRELOAD_ROUTES = [
  '/dictionary',
  '/leaderboard',
  '/suggestions',
  '/settings',
  '/profile',
  '/friends',
  '/mock-exam',
  '/practice/kanji',
  '/practice/vocabulary',
  '/practice/grammar',
  '/practice/comprehension',
  '/practice/listening',
  '/practice/random',
];

let preloadStarted = false;
let memoryDictCache = null;
const dictChunkCache = new Map();
const dictInFlight = new Map();

function makeDictKey(q = '', level = 'All', page = 0) {
  return `${(q || '').trim()}|${level || 'All'}|${page || 0}`;
}

export function getCachedDictionaryChunk({ q = '', level = 'All', page = 0 }) {
  const key = makeDictKey(q, level, page);
  const hit = dictChunkCache.get(key);
  if (hit && Date.now() - hit.timestamp < CACHE_TTL_MS) {
    return hit.items;
  }
  if ((q || '').trim() === '' && (level || 'All') === 'All' && page === 0) {
    return getPreloadedDictionary();
  }
  return null;
}

export function setCachedDictionaryChunk({ q = '', level = 'All', page = 0 }, items) {
  const key = makeDictKey(q, level, page);
  const normalized = Array.isArray(items) ? items : [];
  if (dictChunkCache.size > 60) {
    const oldestKey = dictChunkCache.keys().next().value;
    if (oldestKey !== undefined) dictChunkCache.delete(oldestKey);
  }
  dictChunkCache.set(key, { timestamp: Date.now(), items: normalized });
  if ((q || '').trim() === '' && (level || 'All') === 'All' && page === 0) {
    setPreloadedDictionary(normalized);
  }
}

export async function fetchDictionaryChunk({ q = '', level = 'All', page = 0 }) {
  const cached = getCachedDictionaryChunk({ q, level, page });
  if (cached) return { data: cached, error: null };

  const key = makeDictKey(q, level, page);
  if (dictInFlight.has(key)) {
    return dictInFlight.get(key);
  }

  const params = new URLSearchParams({
    q: (q || '').trim(),
    level: level || 'All',
    page: String(page || 0),
  });

  const promise = fetch(`/api/dictionary?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
    .then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { data: [], error: body?.error || `HTTP ${res.status}` };
      }
      const items = Array.isArray(body?.items) ? body.items : [];
      setCachedDictionaryChunk({ q, level, page }, items);
      return { data: items, error: null };
    })
    .catch((err) => ({ data: [], error: err?.message || 'Network error' }))
    .finally(() => {
      dictInFlight.delete(key);
    });

  dictInFlight.set(key, promise);
  return promise;
}

export function preloadNextDictionaryChunk({ q = '', level = 'All', page = 0 }) {
  if (typeof window === 'undefined') return;
  const maxPage = (q || '').trim() ? 40 : 20;
  if (page < 0 || page > maxPage) return;
  if (getCachedDictionaryChunk({ q, level, page })) return;
  fetchDictionaryChunk({ q, level, page }).catch(() => {});
}

export function getPreloadedDictionary() {
  if (memoryDictCache && Date.now() - memoryDictCache.timestamp < CACHE_TTL_MS) {
    return memoryDictCache.items;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem('otakufy_dict_initial_cache');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.timestamp < CACHE_TTL_MS && Array.isArray(parsed.items)) {
      memoryDictCache = parsed;
      return parsed.items;
    }
  } catch {}
  return null;
}

export function setPreloadedDictionary(items) {
  const payload = { timestamp: Date.now(), items: Array.isArray(items) ? items : [] };
  memoryDictCache = payload;
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem('otakufy_dict_initial_cache', JSON.stringify(payload));
    } catch {}
  }
}

export function triggerAppPreload(router, userId) {
  if (typeof window === 'undefined' || preloadStarted) return;
  preloadStarted = true;

  // 1. Prefetch all primary Next.js route bundles immediately
  if (router?.prefetch) {
    PRELOAD_ROUTES.forEach((route) => {
      try {
        router.prefetch(route);
      } catch {}
    });
  }

  // 2. Preload Dictionary initial 2 chunks (page 0 + page 1 for instant Load More)
  preloadNextDictionaryChunk({ q: '', level: 'All', page: 0 });
  preloadNextDictionaryChunk({ q: '', level: 'All', page: 1 });

  // 3. Preload Leaderboard cache if missing/stale
  try {
    const lbRaw = sessionStorage.getItem('otakufy_leaderboard_cache');
    const lbFresh = lbRaw && Date.now() - JSON.parse(lbRaw).timestamp < CACHE_TTL_MS;
    if (!lbFresh) {
      if (userId) {
        supabase.rpc('get_leaderboard_state', { caller_id: userId }).then(({ data }) => {
          if (data) {
            try {
              sessionStorage.setItem('otakufy_leaderboard_cache', JSON.stringify({
                timestamp: Date.now(),
                leaderboard: data.top_50 || [],
                callerData: data.caller || null,
              }));
            } catch {}
          }
        }).catch(() => {});
      } else {
        supabase
          .from('global_leaderboard')
          .select('*')
          .limit(50)
          .order('xp', { ascending: false })
          .then(({ data }) => {
            if (data) {
              try {
                sessionStorage.setItem('otakufy_leaderboard_cache', JSON.stringify({
                  timestamp: Date.now(),
                  leaderboard: data,
                  callerData: null,
                }));
              } catch {}
            }
          }).catch(() => {});
      }
    }
  } catch {}

  // 4. Preload Suggestions initial board cache if missing/stale
  try {
    const sugRaw = sessionStorage.getItem('otakufy_suggestions_cache_board');
    const sugFresh = sugRaw && Date.now() - JSON.parse(sugRaw).timestamp < CACHE_TTL_MS;
    if (!sugFresh) {
      SuggestionRepository.getSuggestionsByTab('board')
        .then(({ data, error }) => {
          if (!error && data) {
            try {
              sessionStorage.setItem('otakufy_suggestions_cache_board', JSON.stringify({
                timestamp: Date.now(),
                suggestions: data,
              }));
            } catch {}
          }
        })
        .catch(() => {});
    }
  } catch {}
}
