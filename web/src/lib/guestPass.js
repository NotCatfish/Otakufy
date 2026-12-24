import crypto from 'node:crypto';
import { getClientIp } from './rateLimit.js';

export const GUEST_PASS_COOKIE_NAME = 'otakufy_guest_pass';
export const GUEST_PASS_TTL_SECONDS = 12 * 60 * 60; // 12 hours

function getGuestPassSecret() {
  const configured = (process.env.GUEST_PASS_SECRET || process.env.PROXY_SHARED_SECRET || '').trim();
  if (configured) return configured;
  return process.env.NODE_ENV === 'production' ? '' : 'otakufy-local-guest-pass-secret';
}

function getIpPrefix(rawIp) {
  const ip = String(rawIp || 'unknown').trim();
  if (!ip || ip === 'unknown') return 'unknown';
  if (ip.includes(':')) {
    // IPv6: bind to /48 prefix (first 3 groups)
    return ip.split(':').slice(0, 3).join(':');
  }
  const parts = ip.split('.');
  if (parts.length === 4) {
    // IPv4: bind to /24 prefix (tolerant of mobile tower handoffs)
    return parts.slice(0, 3).join('.');
  }
  return ip;
}

function computeIpHash(request, secret) {
  const prefix = getIpPrefix(getClientIp(request));
  return crypto.createHmac('sha256', secret).update(`gp-ip:${prefix}`).digest('hex').slice(0, 16);
}

function signPayload(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function extractCookieValue(cookieHeader, name) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}

export function mintGuestPassCookieValue(request, ttlSeconds = GUEST_PASS_TTL_SECONDS) {
  const secret = getGuestPassSecret();
  if (!secret) {
    return null;
  }
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const ipHash = computeIpHash(request, secret);
  const payload = `${exp}.${ipHash}`;
  const sig = signPayload(payload, secret);
  return `${payload}.${sig}`;
}

export function verifyGuestPassCookie(request) {
  const isProd = process.env.NODE_ENV === 'production';
  const hasTurnstileSecret = Boolean((process.env.TURNSTILE_SECRET_KEY || '').trim());

  // Allow seamless local dev/test without a Turnstile site key unless explicitly configured.
  if (!isProd && !hasTurnstileSecret) {
    return true;
  }

  const secret = getGuestPassSecret();
  if (!secret) {
    return false;
  }

  const cookieVal = extractCookieValue(request?.headers?.get?.('cookie') || '', GUEST_PASS_COOKIE_NAME);
  if (!cookieVal) return false;

  const parts = cookieVal.split('.');
  if (parts.length !== 3) return false;

  const [expStr, ipHash, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    return false;
  }
  if (!ipHash || !sig) return false;

  const expectedIpHash = computeIpHash(request, secret);
  if (ipHash.length !== expectedIpHash.length) return false;
  try {
    const aIp = Buffer.from(ipHash, 'utf8');
    const bIp = Buffer.from(expectedIpHash, 'utf8');
    if (!crypto.timingSafeEqual(aIp, bIp)) return false;

    const expectedSig = signPayload(`${expStr}.${ipHash}`, secret);
    const aSig = Buffer.from(sig, 'utf8');
    const bSig = Buffer.from(expectedSig, 'utf8');
    if (aSig.length !== bSig.length) return false;
    return crypto.timingSafeEqual(aSig, bSig);
  } catch {
    return false;
  }
}

export function isGuestPassRequired() {
  const isProd = process.env.NODE_ENV === 'production';
  const hasTurnstileSecret = Boolean((process.env.TURNSTILE_SECRET_KEY || '').trim());
  return isProd || hasTurnstileSecret;
}
