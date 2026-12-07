import crypto from 'node:crypto';

export const DELETION_TOKEN_TTL_SECONDS = 900; // 15 minutes
const ALLOWED_ORIGINS = new Set(
  process.env.NODE_ENV === 'production'
    ? ['https://otakufy.vercel.app']
    : ['https://otakufy.vercel.app', 'http://localhost:3000']
);

function getDeletionSigningSecret() {
  const explicit = process.env.DELETION_TOKEN_SECRET || process.env.PROXY_SHARED_SECRET;
  if (explicit) return explicit;
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return crypto
      .createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY)
      .update('otakufy:account-delete:v1')
      .digest('hex');
  }
  throw new Error('Server signing secret is not configured.');
}

export function hashDeletionNonce(nonce) {
  return crypto.createHash('sha256').update(String(nonce || '')).digest('hex');
}

export function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Resolve a strictly allowlisted origin for auth/email redirect URLs.
 * @param {Request} request
 * @returns {string}
 */
export function resolveAllowedAppOrigin(request) {
  const originHeader = request?.headers?.get?.('origin');
  if (originHeader && ALLOWED_ORIGINS.has(originHeader)) {
    return originHeader;
  }

  const hostHeader = request?.headers?.get?.('host')?.toLowerCase();
  if (
    process.env.NODE_ENV !== 'production' &&
    (hostHeader === 'localhost:3000' || hostHeader === '127.0.0.1:3000')
  ) {
    return 'http://localhost:3000';
  }
  if (hostHeader === 'otakufy.vercel.app') {
    return 'https://otakufy.vercel.app';
  }

  return process.env.NODE_ENV === 'production' ? 'https://otakufy.vercel.app' : 'http://localhost:3000';
}

/**
 * Mint a short-lived, single-use HMAC-signed deletion token bound to a specific user ID.
 * @param {string} userId
 * @param {number} [ttlSeconds]
 */
export function mintDeletionToken(userId, ttlSeconds = DELETION_TOKEN_TTL_SECONDS) {
  if (!userId || typeof userId !== 'string') {
    throw new Error('Valid userId is required to mint deletion token.');
  }
  const secret = getDeletionSigningSecret();
  const nonce = crypto.randomUUID();
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadB64 = Buffer.from(JSON.stringify({ sub: userId, nonce, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return {
    token: `${payloadB64}.${sig}`,
    nonceHash: hashDeletionNonce(nonce),
    exp,
  };
}

/**
 * Verify an HMAC-signed deletion token, expiry, and user binding.
 * @param {string} token
 * @param {string} expectedUserId
 */
export function verifyDeletionToken(token, expectedUserId) {
  if (!token || typeof token !== 'string' || !expectedUserId) {
    return { valid: false, reason: 'Missing deletion verification token.' };
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'Invalid deletion verification token format.' };
  }

  const [payloadB64, providedSig] = parts;
  let expectedSig;
  try {
    const secret = getDeletionSigningSecret();
    expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  } catch {
    return { valid: false, reason: 'Deletion verification service is misconfigured.' };
  }

  if (!timingSafeEqualHex(providedSig, expectedSig)) {
    return { valid: false, reason: 'Invalid or tampered deletion verification token.' };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'Malformed deletion verification token.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload || typeof payload.exp !== 'number' || payload.exp < nowSec) {
    return { valid: false, reason: 'This deletion verification link has expired. Please request a new one.' };
  }
  if (payload.sub !== expectedUserId) {
    return { valid: false, reason: 'This deletion verification link belongs to a different account.' };
  }
  if (!payload.nonce || typeof payload.nonce !== 'string') {
    return { valid: false, reason: 'Malformed deletion token nonce.' };
  }

  return {
    valid: true,
    nonceHash: hashDeletionNonce(payload.nonce),
    exp: payload.exp,
  };
}
