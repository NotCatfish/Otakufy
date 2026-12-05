import { createClient } from '@supabase/supabase-js';

function getServerSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function getTopDictionaryEntries(limit = 1000) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 1000), 1000);
  const admin = getServerSupabaseAdmin();
  if (!admin) return [];

  const { data, error } = await admin
    .from('dictionary_entries')
    .select('id, headword, reading, jlpt_level, freq_rank')
    .order('freq_rank', { ascending: true })
    .limit(safeLimit);

  if (error || !Array.isArray(data)) return [];
  return data;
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
