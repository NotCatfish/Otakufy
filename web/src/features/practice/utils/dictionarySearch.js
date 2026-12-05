function cleanString(str) {
  if (!str) return '';
  return str.toLowerCase().replace(/^[\s~～\uff5e\(\)-]+/, '').trim();
}

function getCandidates(item) {
  const headword = item.headword || item.kanji || '';
  const reading = item.reading || '';
  const altForms = Array.isArray(item.alt_forms) ? item.alt_forms : [];
  const altReadings = Array.isArray(item.alt_readings) ? item.alt_readings : [];
  const glosses = Array.isArray(item.senses)
    ? item.senses.flatMap((s) => (Array.isArray(s.glosses) ? s.glosses : []))
    : [];

  return [
    { val: headword.toLowerCase(), clean: cleanString(headword) },
    { val: reading.toLowerCase(), clean: cleanString(reading) },
    ...altForms.map((f) => ({ val: f.toLowerCase(), clean: cleanString(f) })),
    ...altReadings.map((r) => ({ val: r.toLowerCase(), clean: cleanString(r) })),
    ...glosses.map((g) => ({ val: g.toLowerCase(), clean: cleanString(g) })),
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

  return { priority: 3, sortKey: cleanString(item.headword || '') };
}

export function sortDictionaryResults(items, sq) {
  if (!sq || !sq.trim()) return items;
  const q = sq.trim().toLowerCase();

  const decorated = items.map((item) => ({
    item,
    ...getPriorityAndSortKey(item, q),
  }));
  decorated.sort((a, b) => a.priority - b.priority || a.sortKey.localeCompare(b.sortKey));
  return decorated.map((entry) => entry.item);
}

export async function queryDictionaryRpc({
  searchQuery,
  jlptLevel,
  page,
}) {
  const params = new URLSearchParams({
    q: (searchQuery || '').trim(),
    level: jlptLevel || 'All',
    page: String(page || 0),
  });

  try {
    const res = await fetch(`/api/dictionary?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { data: [], error: body?.error || `HTTP ${res.status}` };
    }
    return { data: Array.isArray(body?.items) ? body.items : [], error: null };
  } catch (err) {
    return { data: [], error: err?.message || 'Network error' };
  }
}
