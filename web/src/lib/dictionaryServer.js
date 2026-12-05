import { createClient } from '@supabase/supabase-js';

function getServerSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function getTopDictionaryEntries(limit = 500) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 500), 1000);
  const admin = getServerSupabaseAdmin();
  if (!admin) return [];

  // Strictly N4–N1 (exclude N5 and unranked/non-JLPT) and pull a 2,000-entry pool to rank by card completeness
  const { data: candidates, error } = await admin
    .from('dictionary_entries')
    .select('id, headword, reading, jlpt_level, is_common, freq_rank')
    .in('jlpt_level', ['N4', 'N3', 'N2', 'N1'])
    .order('freq_rank', { ascending: true, nullsFirst: false })
    .limit(2000);

  if (error || !Array.isArray(candidates) || candidates.length === 0) return [];

  const ids = candidates.map((c) => c.id);
  const chunkSize = 500;
  const chunks = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }

  const [senseChunks, exampleChunks] = await Promise.all([
    Promise.all(
      chunks.map((chunk) =>
        admin
          .from('dictionary_senses')
          .select('entry_id, pos, glosses, tags')
          .in('entry_id', chunk)
      )
    ),
    Promise.all(
      chunks.map((chunk) =>
        admin
          .from('dictionary_examples')
          .select('entry_id, jp_text, en_text')
          .in('entry_id', chunk)
      )
    ),
  ]);

  const senseStats = new Map();
  for (const res of senseChunks) {
    for (const row of res?.data || []) {
      const prev = senseStats.get(row.entry_id) || { hasSense: false, hasPos: false, hasTags: false };
      if (Array.isArray(row.glosses) ? row.glosses.length > 0 : Boolean(row.glosses)) {
        prev.hasSense = true;
      }
      if (Array.isArray(row.pos) ? row.pos.length > 0 : Boolean(row.pos)) {
        prev.hasPos = true;
      }
      if (Array.isArray(row.tags) ? row.tags.length > 0 : Boolean(row.tags)) {
        prev.hasTags = true;
      }
      senseStats.set(row.entry_id, prev);
    }
  }

  const exampleSet = new Set();
  for (const res of exampleChunks) {
    for (const row of res?.data || []) {
      if (row.jp_text && row.en_text) {
        exampleSet.add(row.entry_id);
      }
    }
  }

  const scored = candidates.map((entry) => {
    const senses = senseStats.get(entry.id);
    let score = 0;
    if (exampleSet.has(entry.id)) score += 4;
    if (senses?.hasSense) score += 2;
    if (senses?.hasPos) score += 1;
    if (senses?.hasTags) score += 2;
    if (entry.reading) score += 1;
    if (entry.freq_rank != null) score += 1;
    if (entry.is_common) score += 1;
    return { ...entry, _completeness: score };
  });

  scored.sort((a, b) => {
    if (b._completeness !== a._completeness) return b._completeness - a._completeness;
    const freqA = a.freq_rank ?? Number.MAX_SAFE_INTEGER;
    const freqB = b.freq_rank ?? Number.MAX_SAFE_INTEGER;
    if (freqA !== freqB) return freqA - freqB;
    return a.id - b.id;
  });

  return scored.slice(0, safeLimit).map(({ _completeness, ...rest }) => rest);
}

export async function getDictionaryEntriesByLevel(jlptLevel, limit = 24) {
  const level = String(jlptLevel || '').toUpperCase();
  if (!['N5', 'N4', 'N3', 'N2', 'N1'].includes(level)) return [];

  const admin = getServerSupabaseAdmin();
  if (!admin) return [];

  const { data, error } = await admin.rpc('search_dictionary_v2', {
    query_text: '',
    jlpt_filter: level,
    offset_num: 0,
    limit_num: Math.min(Math.max(1, Number(limit) || 24), 48),
  });

  if (error || !Array.isArray(data)) return [];
  return data;
}

export async function getDictionaryEntryById(rawId) {
  const match = String(rawId || '').match(/^(\d+)/);
  if (!match) return null;
  const entryId = Number(match[1]);
  if (!Number.isSafeInteger(entryId) || entryId <= 0) return null;

  const admin = getServerSupabaseAdmin();
  if (!admin) return null;

  const [{ data: entry, error: entryErr }, { data: senses }, { data: examples }] =
    await Promise.all([
      admin
        .from('dictionary_entries')
        .select('id, headword, reading, alt_forms, alt_readings, jlpt_level, is_common, freq_rank')
        .eq('id', entryId)
        .maybeSingle(),
      admin
        .from('dictionary_senses')
        .select('sense_order, pos, glosses, tags')
        .eq('entry_id', entryId)
        .order('sense_order', { ascending: true }),
      admin
        .from('dictionary_examples')
        .select('id, example_order, jp_text, en_text')
        .eq('entry_id', entryId)
        .order('example_order', { ascending: true }),
    ]);

  if (entryErr || !entry) return null;

  const kanjiChars = Array.from(
    new Set(Array.from(entry.headword || '').filter((ch) => /[\u4e00-\u9faf]/.test(ch)))
  );

  let kanjiBreakdown = [];
  if (kanjiChars.length > 0) {
    const { data: kanjiRows } = await admin
      .from('dictionary_kanji')
      .select('kanji, meanings, on_readings, kun_readings, jlpt_level, grade, strokes, freq_rank')
      .in('kanji', kanjiChars);
    if (Array.isArray(kanjiRows)) {
      const byChar = new Map(kanjiRows.map((k) => [k.kanji, k]));
      kanjiBreakdown = kanjiChars.map((ch) => byChar.get(ch)).filter(Boolean);
    }
  }

  return {
    ...entry,
    senses: Array.isArray(senses) ? senses : [],
    examples: Array.isArray(examples) ? examples : [],
    kanji_breakdown: kanjiBreakdown,
  };
}
