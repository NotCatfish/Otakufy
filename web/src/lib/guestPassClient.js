let _handler = null;
let _inFlightPromise = null;

export function registerTurnstileGuestPassHandler(fn) {
  _handler = typeof fn === 'function' ? fn : null;
  return () => {
    if (_handler === fn) _handler = null;
  };
}

export async function requestGuestPass() {
  if (_inFlightPromise) return _inFlightPromise;
  if (!_handler) return false;
  _inFlightPromise = (async () => {
    try {
      return Boolean(await _handler());
    } finally {
      _inFlightPromise = null;
    }
  })();
  return _inFlightPromise;
}

/**
 * Fetch wrapper for guest open-access endpoints:
 * transparently obtains a 12h HttpOnly Turnstile guest pass cookie once if the proxy returns 403 TURNSTILE_REQUIRED.
 */
export async function fetchWithGuestPass(url, init = {}) {
  const opts = { ...init, credentials: init.credentials || 'same-origin' };
  const firstRes = await fetch(url, opts);
  if (firstRes.status !== 403) return firstRes;

  let payload = null;
  try {
    payload = await firstRes.clone().json();
  } catch {
    return firstRes;
  }
  const code = payload?.detail?.code || payload?.code;
  if (code !== 'TURNSTILE_REQUIRED') return firstRes;

  const ok = await requestGuestPass();
  if (!ok) return firstRes;

  return fetch(url, opts);
}
