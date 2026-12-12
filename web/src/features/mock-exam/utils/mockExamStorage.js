export const MOCK_LEVELS = [
  { id: 'N1', desc: 'Advanced Mastery' },
  { id: 'N2', desc: 'Upper Intermediate' },
  { id: 'N3', desc: 'Intermediate Japanese' },
  { id: 'N4', desc: 'Elementary Japanese' },
  { id: 'N5', desc: 'Basic Japanese' },
  { id: 'Random', desc: 'Mixed N1–N5' },
];

export const STORAGE_PREFIX = 'otakufy_mock_saves_';
export const STRICT_STORAGE_KEY = 'otakufy_strict_exam';

export function loadSlots(level) {
  if (typeof window === 'undefined') return [null, null];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${level}`);
    const parsed = raw ? JSON.parse(raw) : [null, null];
    return Array.isArray(parsed) && parsed.length === 2
      ? parsed
      : [parsed[0] || null, parsed[1] || null];
  } catch {
    return [null, null];
  }
}

export function saveSlots(level, slots) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${level}`, JSON.stringify(slots));
  } catch (e) {
    console.warn('Failed to persist mock exam save slot:', e);
  }
}

let _strictSaveTimer = null;
let _pendingStrictSession = null;

function _flushStrictSave() {
  if (_strictSaveTimer) {
    clearTimeout(_strictSaveTimer);
    _strictSaveTimer = null;
  }
  if (_pendingStrictSession !== null) {
    const toWrite = _pendingStrictSession;
    _pendingStrictSession = null;
    try {
      localStorage.setItem(STRICT_STORAGE_KEY, JSON.stringify(toWrite));
    } catch (e) {
      console.warn('Failed to persist strict exam:', e);
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', _flushStrictSave);
}

export function saveStrictSession(session) {
  if (typeof window === 'undefined') return;
  if (_strictSaveTimer) {
    clearTimeout(_strictSaveTimer);
    _strictSaveTimer = null;
  }
  _pendingStrictSession = null;
  try {
    if (!session) {
      localStorage.removeItem(STRICT_STORAGE_KEY);
    } else {
      localStorage.setItem(STRICT_STORAGE_KEY, JSON.stringify(session));
    }
  } catch (e) {
    console.warn('Failed to persist strict exam:', e);
  }
}

export function saveStrictSessionDebounced(session, delayMs = 300) {
  if (typeof window === 'undefined') return;
  if (!session) {
    saveStrictSession(null);
    return;
  }
  _pendingStrictSession = session;
  if (_strictSaveTimer) clearTimeout(_strictSaveTimer);
  _strictSaveTimer = setTimeout(_flushStrictSave, delayMs);
}

export function reconcileStrictDeadlines(session) {
  if (!session || !session.exam) return session;
  const now = Date.now();
  const breakMs = (session.exam?.config?.break_min || 15) * 60 * 1000;
  const part2Ms = (session.exam?.part2?.time_limit_seconds || 2400) * 1000;
  const next = { ...session };

  if (next.stage === 'part1' && next.part1Deadline && now >= next.part1Deadline) {
    next.stage = 'break';
    next.breakDeadline = next.part1Deadline + breakMs;
  }
  if (next.stage === 'break' && next.breakDeadline && now >= next.breakDeadline) {
    next.stage = 'part2';
    next.part2Deadline = next.breakDeadline + part2Ms;
  }
  if (next.stage === 'part2' && next.part2Deadline && now >= next.part2Deadline) {
    next.stage = 'finished';
  }
  return next;
}
