export function parseInitialQuizParam(name, fallback = null) {
  if (typeof window === 'undefined') return fallback;
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = window.location.hash
    ? new URLSearchParams(window.location.hash.replace('#', '?'))
    : null;
  return searchParams.get(name) || (hashParams && hashParams.get(name)) || fallback;
}

export function shuffleArray(items) {
  const arr = [...(items || [])];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function enrichCardSenses(card) {
  let cardSenses = card.senses;
  if (typeof cardSenses === 'string') {
    try {
      cardSenses = JSON.parse(cardSenses);
    } catch {
      cardSenses = [];
    }
  }
  if (!Array.isArray(cardSenses) || cardSenses.length === 0) {
    const rawM = card.meaning || card.meanings;
    const meanings = Array.isArray(rawM)
      ? rawM
      : typeof rawM === 'string'
      ? rawM.split(',').map((m) => m.trim())
      : [];
    cardSenses = meanings.map((m, idx) => ({
      sense_index: idx + 1,
      pos: [],
      meanings: [m],
    }));
  }
  return { ...card, senses: cardSenses };
}

function normalizeQuizRow(row, category) {
  const effectiveCategory = category === 'random' ? row._source : category;

  if (effectiveCategory === 'vocabulary' || effectiveCategory === 'grammar') {
    let opts = row.options;
    if (typeof opts === 'string') opts = JSON.parse(opts);
    return {
      id: row.id,
      type: row.question_type,
      target: row.target_word,
      text: row.question_text,
      options: Array.isArray(opts) ? shuffleArray(opts) : [],
      answer: row.correct_answer,
      _source: effectiveCategory,
      example: row.example_ja
        ? { ja: row.example_ja, ro: row.example_ro, en: row.example_en }
        : null,
    };
  }

  if (effectiveCategory === 'listening') {
    const opts = Array.isArray(row.options) ? row.options : [];
    const finalOpts = row.hide_options_until_reveal ? [...opts] : shuffleArray(opts);
    return {
      id: row.id,
      type: 'listening',
      listeningType: row.question_type,
      situation: row.situation,
      prompt: row.prompt,
      dialogue: row.dialogue || [],
      options: finalOpts,
      answer: row.answer,
      hide_options_until_reveal: Boolean(row.hide_options_until_reveal),
      explanation: row.explanation || null,
      audioUrl: `/api/listening/audio/${row.id}`,
      _source: 'listening',
    };
  }

  if (effectiveCategory === 'comprehension') {
    try {
      const subQ = (typeof row.options === 'string' ? JSON.parse(row.options) : row.options) || {};
      const subA =
        (typeof row.correct_answer === 'string'
          ? JSON.parse(row.correct_answer)
          : row.correct_answer) || {};

      return Object.keys(subQ).map((key) => ({
        id: `${row.id}_${key}`,
        parent_id: row.id,
        type: 'comprehension',
        title: row.target_word,
        passage: row.question_text,
        text: subQ[key].text,
        options: shuffleArray(subQ[key].options || []),
        answer: subA[key],
        _source: effectiveCategory,
      }));
    } catch (e) {
      console.error('Error parsing comprehension:', e);
      return [];
    }
  }

  const enriched = enrichCardSenses(row);
  return {
    id: row.id,
    kanji: row.kanji,
    reading: row.readings || [],
    meaning: row.meanings || [],
    senses: enriched.senses,
    example: row.example_ja
      ? { ja: row.example_ja, ro: row.example_ro, en: row.example_en }
      : null,
    _source: effectiveCategory,
  };
}

export function buildNormalizedSessionDeck(deckData, category, amount) {
  const pool = [...(deckData || [])];
  const n = pool.length;
  const sessionDeck = [];

  // Partial Fisher-Yates: draw & normalize only until k cards are collected (O(k) vs O(N))
  for (let i = 0; i < n && sessionDeck.length < amount; i += 1) {
    const j = i + Math.floor(Math.random() * (n - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
    const normalized = normalizeQuizRow(pool[i], category);
    if (Array.isArray(normalized)) {
      sessionDeck.push(...normalized);
    } else if (normalized) {
      sessionDeck.push(normalized);
    }
  }

  const clamped = sessionDeck.slice(0, amount);
  return {
    sessionDeck: clamped,
    finalAmount: clamped.length,
  };
}

const LEVEL_XP_MAP = { N4: 11, N3: 13, N2: 16, N1: 20 };

export function calculateCardXP(card, fallbackLevel, isPartial = false) {
  const jlpt = card.jlpt_level || fallbackLevel || 'N5';
  const baseXP = LEVEL_XP_MAP[jlpt] || 10;
  return isPartial ? Math.floor(baseXP / 2) : baseXP;
}

export function reshuffleCard(card) {
  if (!card?.options || !Array.isArray(card.options)) return card;
  return { ...card, options: shuffleArray(card.options) };
}
