import { supabase } from '../../auth/frontend/supabaseClient.js';

const TAB_CONFIG = {
  kanji: { rpc: 'search_kanji_cards', typeMap: null },
  vocabulary: {
    rpc: 'search_vocabulary_cards',
    typeMap: {
      Reading: 'kanji_reading',
      Orthography: 'kanji_writing',
      Paraphrase: 'paraphrase',
      Usage: 'usage',
    },
  },
  grammar: {
    rpc: 'search_grammar_cards',
    typeMap: {
      'Fill In The Blank': 'fill_in_the_blank',
      Scramble: 'scramble',
    },
  },
};

function cleanString(str) {
  if (!str) return '';
  return str.toLowerCase().replace(/^[\s~～\uff5e\(\)-]+/, '').trim();
}

function getCandidates(item) {
  if (item.kanji) {
    const meanings = Array.isArray(item.meanings) ? item.meanings : [item.meanings || ''];
    const readings = Array.isArray(item.readings) ? item.readings : [item.readings || ''];
    return [
      { type: 'exact_kanji', val: item.kanji.toLowerCase(), clean: cleanString(item.kanji) },
      ...meanings.map((m) => ({ type: 'meaning', val: m.toLowerCase(), clean: cleanString(m) })),
      ...readings.map((r) => ({ type: 'reading', val: r.toLowerCase(), clean: cleanString(r) })),
    ];
  }

  const target = item.target_word || '';
  const ans = item.correct_answer || '';
  const opts = Array.isArray(item.options) ? item.options : [item.options || ''];
  return [
    { type: 'target', val: target.toLowerCase(), clean: cleanString(target) },
    { type: 'answer', val: ans.toLowerCase(), clean: cleanString(ans) },
    ...opts.map((o) => ({ type: 'option', val: o.toLowerCase(), clean: cleanString(o) })),
  ];
}

function getPriorityAndSortKey(item, q) {
  const cands = getCandidates(item);
  const exactMatch = cands.find((c) => c.clean === q || c.val === q);
  if (exactMatch) return { priority: 0, sortKey: exactMatch.clean || exactMatch.val };

  const prefixMatches = cands.filter((c) => c.clean.startsWith(q));
  if (prefixMatches.length > 0) {
    prefixMatches.sort((a, b) => a.clean.length - b.clean.length || a.clean.localeCompare(b.clean));
    return { priority: 1, sortKey: prefixMatches[0].clean };
  }

  const containsMatches = cands.filter((c) => c.clean.includes(q) || c.val.includes(q));
  if (containsMatches.length > 0) {
    containsMatches.sort((a, b) => a.clean.length - b.clean.length || a.clean.localeCompare(b.clean));
    return { priority: 2, sortKey: containsMatches[0].clean };
  }

  return { priority: 3, sortKey: cleanString(item.kanji || item.target_word || '') };
}

export function sortDictionaryResults(items, sq) {
  if (!sq || !sq.trim()) return items;
  const q = sq.trim().toLowerCase();

  // Schwartzian transform: decorate each item once in O(N) before O(N log N) sorting
  const decorated = items.map((item) => ({
    item,
    ...getPriorityAndSortKey(item, q),
  }));
  decorated.sort((a, b) => a.priority - b.priority || a.sortKey.localeCompare(b.sortKey));
  return decorated.map((entry) => entry.item);
}

export async function queryDictionaryRpc({
  activeTab,
  searchQuery,
  jlptLevel,
  questionType,
  page,
  itemsPerPage,
}) {
  const config = TAB_CONFIG[activeTab];
  if (!config) return { data: [], error: null };

  const params = {
    query_text: searchQuery.trim(),
    jlpt_filter: jlptLevel,
    offset_num: page * itemsPerPage,
    limit_num: itemsPerPage,
  };
  if (config.typeMap) {
    params.q_type_filter =
      questionType !== 'All' ? config.typeMap[questionType] || questionType : 'All';
  }

  const { data, error } = await supabase.rpc(config.rpc, params);
  return { data: data || [], error };
}
