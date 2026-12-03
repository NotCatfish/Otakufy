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

function hashRateLimitKey(rawKey) {
  const salt = (process.env.PROXY_SHARED_SECRET || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (salt) {
    return crypto.createHmac('sha256', salt).update(String(rawKey)).digest('hex').slice(0, 24);
  }
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex').slice(0, 24);
}

export async function rateLimitDistributed(key, limit = 10, windowMs = 60_000) {
  const redisUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/$/, '');
  const redisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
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
        body: JSON.stringify([['INCR', redisKey], ['EXPIRE', redisKey, windowSec + 10]]),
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
    } catch {
      // Fallback to local memory limiter if Redis is temporarily unreachable
    }
  } else if (!_warnedLocalFallback && (process.env.VERCEL || process.env.NODE_ENV === 'production')) {
    _warnedLocalFallback = true;
    console.warn('[rateLimit] UPSTASH_REDIS_REST_URL/TOKEN not set; using ephemeral per-instance rate limiting.');
  }
  return rateLimit(key, limit, windowMs);
}

/**
 * Get the best available client IP from trusted Vercel/proxy headers.
 */
export function getClientIp(request) {
  return (
    request.headers.get('x-vercel-forwarded-for') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}
