import { getClientIp } from './rateLimit.js';

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Verify a single-use Cloudflare Turnstile token server-side.
 * Fails closed in production if TURNSTILE_SECRET_KEY is missing.
 *
 * @param {string} token
 * @param {Request} request
 * @returns {Promise<{ ok: boolean, status?: number, error?: string }>}
 */
export async function verifyTurnstileToken(token, request) {
  const secret = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (!secret) {
    if (isProd) {
      return {
        ok: false,
        status: 503,
        error: 'Human verification is temporarily unavailable.',
      };
    }
    return { ok: true };
  }

  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (!cleanToken || cleanToken.length > 4096) {
    return {
      ok: false,
      status: 400,
      error: 'Please complete the human verification challenge before continuing.',
    };
  }

  try {
    const remoteip = getClientIp(request);
    const body = new URLSearchParams({
      secret,
      response: cleanToken,
    });
    if (remoteip && remoteip !== 'unknown') {
      body.set('remoteip', remoteip);
    }

    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        error: 'Could not verify human verification challenge right now.',
      };
    }
    const data = await res.json().catch(() => ({}));
    if (data?.success !== true) {
      return {
        ok: false,
        status: 403,
        error: 'Human verification failed or expired. Please retry the challenge.',
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 502,
      error: 'Could not reach verification service. Please retry.',
    };
  }
}
