import crypto from 'node:crypto';

/**
 * Simple in-memory rate limiter with LRU size bound and automatic cleanup.
 * Resets per server restart (good enough for serverless/edge; each instance has its own store).
 * Key: IP address or user identifier
 * Value: { count, resetAt }
 */
const store = new Map();

// Periodic sweep every 5 minutes to prevent memory leaks from one-off spoofed IPs
if (typeof setInterval !== 'undefined') {
  setInterval(() => {
    const now = Date.now();
    for (const [key, value] of store.entries()) {
      if (now > value.resetAt) {
        store.delete(key);
      }
    }
  }, 300_000).unref?.();
}

/**
 * Check rate limit for a given key.
 * @param {string} key       - unique identifier (IP or user ID)
 * @param {number} limit     - max requests allowed in the window
 * @param {number} windowMs  - time window in milliseconds
 * @returns {{ allowed: boolean, remaining: number, resetAt: number }}
 */
export function rateLimit(key, limit = 10, windowMs = 60_000) {
  const now = Date.now();

  // Prevent memory exhaustion during DDoS/spoofed IP floods
  if (store.size > 5000) {
    // Delete the oldest 1000 entries instead of clearing completely
    const iterator = store.keys();
    for (let i = 0; i < 1000; i++) {
      const key = iterator.next().value;
      if (key !== undefined) {
        store.delete(key);
      }
    }
  }

  const entry = store.get(key);

  if (!entry || now > entry.resetAt) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, resetAt: now + windowMs };
  }

  if (entry.count >= limit) {
    return { allowed: false, remaining: 0, resetAt: entry.resetAt };
  }

  entry.count += 1;
  return { allowed: true, remaining: limit - entry.count, resetAt: entry.resetAt };
}

let _warnedLocalFallback = false;

export function getUpstashConfig() {
  const redisUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/$/, '');
  const redisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return { redisUrl, redisToken };
}

function hashRateLimitKey(rawKey) {
  const salt = (process.env.PROXY_SHARED_SECRET || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (salt) {
    return crypto.createHmac('sha256', salt).update(String(rawKey)).digest('hex').slice(0, 24);
  }
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex').slice(0, 24);
}

const UPSTASH_INCR_EXPIRE_LUA =
  "local c=redis.call('INCR',KEYS[1]);if c==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end;return c";
const UPSTASH_INCRBY_EXPIRE_LUA =
  "local c=redis.call('INCRBY',KEYS[1],ARGV[1]);if c==tonumber(ARGV[1]) then redis.call('EXPIRE',KEYS[1],ARGV[2]) end;return c";

export async function rateLimitDistributed(key, limit = 10, windowMs = 60_000) {
  const { redisUrl, redisToken } = getUpstashConfig();
  if (redisUrl && redisToken) {
    try {
      const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
      const bucket = Math.floor(Date.now() / windowMs);
      const hashedKey = hashRateLimitKey(key);
      const redisKey = `web_rl:${hashedKey}:${bucket}`;
      const res = await fetch(`${redisUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${redisToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([['EVAL', UPSTASH_INCR_EXPIRE_LUA, 1, redisKey, windowSec + 10]]),
        signal: AbortSignal.timeout(2_000),
      });
      if (res.ok) {
        const data = await res.json();
        const count = Number(data?.[0]?.result || 0);
        return {
          allowed: count <= limit,
          remaining: Math.max(0, limit - count),
          resetAt: (bucket + 1) * windowMs,
        };
      }
      console.warn(`[rateLimit] Upstash Redis returned HTTP ${res.status}; falling back to local rate limiter.`);
    } catch (err) {
      console.warn('[rateLimit] Upstash Redis unreachable; falling back to local rate limiter:', err?.message || err);
    }
  } else if (!_warnedLocalFallback && (process.env.VERCEL || process.env.NODE_ENV === 'production')) {
    _warnedLocalFallback = true;
    console.warn('[rateLimit] UPSTASH_REDIS_REST_URL/TOKEN not set; using ephemeral per-instance rate limiting.');
  }
  return rateLimit(key, limit, windowMs);
}

/**
 * Enforce an Upstash-backed daily quota (returns false when Redis is unset,
 * unreachable, or dailyLimit is exceeded so optional cache writes skip safely).
 */
export async function consumeUpstashDailyQuota(scope, identifier, amount = 1, dailyLimit = 200) {
  const step = Math.max(1, Math.trunc(Number(amount) || 0));
  const { redisUrl, redisToken } = getUpstashConfig();
  if (!identifier || !redisUrl || !redisToken) return false;
  try {
    const dayBucket = new Date().toISOString().slice(0, 10);
    const hashed = hashRateLimitKey(`${scope}:${identifier}`);
    const redisKey = `quota:${hashed}:${dayBucket}`;
    const res = await fetch(`${redisUrl}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${redisToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([['EVAL', UPSTASH_INCRBY_EXPIRE_LUA, 1, redisKey, step, 90000]]),
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return false;
    const data = await res.json();
    const total = Number(data?.[0]?.result || 0);
    return total > 0 && total <= dailyLimit;
  } catch {
    return false;
  }
}

/**
 * Revoke all other GoTrue sessions (when accessToken provided) and record a token revocation
 * floor timestamp in Upstash so FastAPI rejects older access tokens after password changes/removal.
 */
export async function recordTokenRevocation(userId, accessToken = null) {
  const sbUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const sbAnon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (accessToken && sbUrl && sbAnon) {
    try {
      await fetch(`${sbUrl}/auth/v1/logout?scope=others`, {
        method: 'POST',
        headers: {
          apikey: sbAnon,
          Authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(3_000),
      });
    } catch (err) {
      console.warn('[rateLimit] Failed to revoke other GoTrue sessions:', err?.message || err);
    }
  }

  const { redisUrl, redisToken } = getUpstashConfig();
  if (!userId || !redisUrl || !redisToken) return;
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    await fetch(`${redisUrl}/set/revoked_before:${encodeURIComponent(userId)}/${nowSec}?EX=86400`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${redisToken}` },
      signal: AbortSignal.timeout(2_000),
    });
  } catch (err) {
    console.warn('[rateLimit] Failed to record token revocation timestamp:', err?.message || err);
  }
}

/**
 * Get the best available client IP from trusted Vercel/proxy headers.
 * In production, trust Vercel's edge header exclusively so callers cannot spoof X-Forwarded-For.
 */
export function getClientIp(request) {
  const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercelIp) return vercelIp;
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    return 'unknown';
  }
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}
