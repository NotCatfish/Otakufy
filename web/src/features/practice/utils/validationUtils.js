import * as wanakana from 'wanakana';

/**
 * Computes Damerau-Levenshtein (optimal string alignment) distance using
 * 3 rolling Int32Array rows (O(L_b) space instead of O(L_a * L_b)).
 */
function damerauLevenshtein(a, b) {
  const al = a.length;
  const bl = b.length;
  if (!al) return bl;
  if (!bl) return al;

  let prevPrev = new Int32Array(bl + 1);
  let prev = new Int32Array(bl + 1);
  let curr = new Int32Array(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;

  for (let i = 1; i <= al; i++) {
    curr[0] = i;
    const ai = a[i - 1];
    const aiPrev = i > 1 ? a[i - 2] : '';

    for (let j = 1; j <= bl; j++) {
      const bj = b[j - 1];
      const cost = ai === bj ? 0 : 1;
      let val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
      if (i > 1 && j > 1 && ai === b[j - 2] && aiPrev === bj) {
        const trans = prevPrev[j - 2] + cost;
        if (trans < val) val = trans;
      }
      curr[j] = val;
    }

    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[bl];
}

/**
 * Evaluates whether two tokens match with adaptive typo tolerance.
 * Short words (<= 3 chars) require exact match; length-diff guards skip impossible pairs in O(1).
 */
function isTypoTokenMatch(userToken, targetToken) {
  if (userToken === targetToken) return true;
  const maxLen = Math.max(userToken.length, targetToken.length);
  if (maxLen <= 3) return false;
  const maxAllowed = maxLen <= 6 ? 1 : 2;
  if (Math.abs(userToken.length - targetToken.length) > maxAllowed) return false;
  return damerauLevenshtein(userToken, targetToken) <= maxAllowed;
}

export const validateField = (input, correctList, isReading = false) => {
  let normalizedInput = input
    .replace(/[.,;:\!\?\/\\\-_()\[\]{}|~～]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
    
  if (!normalizedInput) return false;

  if (isReading) {
    normalizedInput = wanakana.toKana(normalizedInput);
  }

  const validAnswers = correctList.flatMap(ans => 
      ans.split(',').map(a => a.replace(/[.,;:\!\?\/\\\-_()\[\]{}|~～]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase())
  ).filter(a => a.length > 0);

  // 1. Direct exact phrase match
  if (validAnswers.includes(normalizedInput)) return true;

  const ignoredWords = ['to', 'a', 'an', 'the', 'some', 'something', 'someone'];
  const userTokens = normalizedInput.split(' ').filter(t => !ignoredWords.includes(t) && t.length > 0);
  
  if (userTokens.length === 0) return false;

  // 2. Token-level comparison (with optional typo tolerance for English meanings)
  for (const validAns of validAnswers) {
      const ansTokens = validAns.split(' ').filter(t => !ignoredWords.includes(t) && t.length > 0);
      
      // Exact match after ignoring articles
      if (userTokens.length === ansTokens.length && userTokens.every(t => ansTokens.includes(t))) {
          return true;
      }

      // Typo tolerance only for English meanings (not Kana readings)
      if (!isReading && userTokens.length === ansTokens.length) {
          const allTokensMatchWithTypo = userTokens.every((uTok, idx) => {
              // Try matching against positional token or any unused target token
              return ansTokens.some(aTok => isTypoTokenMatch(uTok, aTok));
          });
          if (allTokensMatchWithTypo) {
              return true;
          }
      }
  }

  return false;
};
