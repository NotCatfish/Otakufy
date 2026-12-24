import { getClientIp } from './rateLimit.js';
import { verifyGuestPassCookie } from './guestPass.js';

const PROXY_SECRET =
  process.env.PROXY_SHARED_SECRET ||
  (process.env.NODE_ENV === 'production' ? '' : 'otakufy-local-proxy-secret');
const API_BASE = (process.env.BACKEND_INTERNAL_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
const MAX_PROXY_BODY_BYTES = 64 * 1024; // 64 KB
const PROXY_TIMEOUT_MS = 15_000;

export function buildCleanForwardHeaders(request) {
  const clientIp = getClientIp(request);
  const headers = {
    'x-proxy-secret': PROXY_SECRET,
    'x-forwarded-for': clientIp === 'unknown' ? '127.0.0.1' : clientIp,
  };

  // Forward only raw Authorization token for cryptographic verification; never pass spoofable x-user-id
  const auth = request.headers.get('authorization');
  if (auth) {
    headers.Authorization = auth;
  }

  // Forward safe Anti-CSRF custom headers required by guest FastAPI endpoints
  const xRequestedWith = request.headers.get('x-requested-with');
  if (xRequestedWith) {
    headers['x-requested-with'] = xRequestedWith;
  }
  const xClientInfo = request.headers.get('x-client-info');
  if (xClientInfo) {
    headers['x-client-info'] = xClientInfo;
  }

  return headers;
}

const ALLOWED_SERVICE_ROUTES = {
  practice: ['meta', 'demo', 'session', 'advance', 'switch', 'srs-due', 'grade', 'reveal', 'srs-add', 'complete-session', 'kanji-window', 'kanji-batch', 'cards-by-ids'],
  listening: ['announcement', 'batch-pack', 'tts', /^audio\/[A-Za-z0-9_-]+$/],
  'mock-exam': ['generate', 'submit-part', 'grade-demo', 'review-details', 'badge/status', 'badge/start', 'badge/save-draft', 'badge/submit'],
};

function requiresGuestPass(servicePrefix, subPath) {
  if (servicePrefix === 'practice') {
    return subPath === 'session' || subPath === 'demo' || subPath === 'cards-by-ids';
  }
  if (servicePrefix === 'mock-exam') {
    return subPath === 'generate' || subPath === 'review-details';
  }
  if (servicePrefix === 'listening') {
    return subPath === 'batch-pack' || subPath === 'tts' || /^audio\/[A-Za-z0-9_-]+$/.test(subPath);
  }
  return false;
}

function isSafeAllowedSubPath(servicePrefix, rawSubPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawSubPath);
  } catch {
    return false;
  }
  if (!decoded || decoded.includes('\\') || decoded.includes('\0') || /%2e|%2f|%5c/i.test(rawSubPath)) {
    return false;
  }
  const segments = decoded.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    return false;
  }
  const rules = ALLOWED_SERVICE_ROUTES[servicePrefix];
  if (!rules) return false;
  return rules.some((rule) => (typeof rule === 'string' ? decoded === rule : rule.test(decoded)));
}

export async function forwardToFastApi(request, { params }, servicePrefix, fallbackErrorMessage) {
  if (!PROXY_SECRET) {
    return new Response(JSON.stringify({ detail: 'Proxy secret not configured' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const { path } = await params;
  const subPath = Array.isArray(path) ? path.join('/') : path || '';
  if (!isSafeAllowedSubPath(servicePrefix, subPath)) {
    return new Response(JSON.stringify({ detail: 'Invalid API route path' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
    });
  }
  const url = new URL(request.url);
  const targetUrl = `${API_BASE}/api/v1/${servicePrefix}/${subPath}${url.search}`;

  try {
    const headers = buildCleanForwardHeaders(request);
    if (!headers.Authorization && requiresGuestPass(servicePrefix, subPath) && !verifyGuestPassCookie(request)) {
      return new Response(
        JSON.stringify({
          detail: {
            code: 'TURNSTILE_REQUIRED',
            message: 'Please complete the quick human verification check to continue.',
          },
        }),
        {
          status: 403,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
        }
      );
    }
    const isPublicGet = (request.method === 'GET' || request.method === 'HEAD') && !headers.Authorization;
    const init = {
      method: request.method,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    };

    if (!isPublicGet) {
      init.cache = 'no-store';
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const contentLength = Number(request.headers.get('content-length') || 0);
      if (Number.isFinite(contentLength) && contentLength > MAX_PROXY_BODY_BYTES) {
        return new Response(JSON.stringify({ detail: 'Request body too large' }), {
          status: 413,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
        });
      }
      const rawBody = await request.text();
      if (Buffer.byteLength(rawBody, 'utf8') > MAX_PROXY_BODY_BYTES) {
        return new Response(JSON.stringify({ detail: 'Request body too large' }), {
          status: 413,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
        });
      }
      headers['Content-Type'] = 'application/json';
      init.body = rawBody;
    }

    const upstream = await fetch(targetUrl, init);
    const respHeaders = {};

    const contentType = upstream.headers.get('content-type');
    if (contentType) respHeaders['Content-Type'] = contentType;
    const location = upstream.headers.get('location');
    if (location) respHeaders.Location = location;
    const etag = upstream.headers.get('etag');
    if (etag) respHeaders.ETag = etag;
    const upstreamVary = upstream.headers.get('vary');
    const varyValues = new Set(
      (upstreamVary || '')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
    );
    varyValues.add('Authorization');
    respHeaders.Vary = Array.from(varyValues).join(', ');

    const upstreamCache = upstream.headers.get('cache-control');
    const isCacheablePublic =
      isPublicGet &&
      upstream.status >= 200 &&
      upstream.status < 300 &&
      upstreamCache &&
      !upstreamCache.includes('no-store') &&
      !upstreamCache.includes('private') &&
      !upstreamCache.includes('no-cache');
    const isDynamicGuestRoute =
      (servicePrefix === 'practice' && (subPath === 'session' || subPath === 'demo' || subPath === 'cards-by-ids')) ||
      (servicePrefix === 'mock-exam' && subPath === 'generate');
    const isEdgeCacheableMeta = servicePrefix === 'practice' && subPath === 'meta';
    if (isDynamicGuestRoute) {
      respHeaders['Cache-Control'] = 'private, no-store';
    } else if (isCacheablePublic && isEdgeCacheableMeta) {
      const publicCdnHeader = 'public, s-maxage=300, stale-while-revalidate=86400';
      respHeaders['Cache-Control'] = 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400';
      respHeaders['CDN-Cache-Control'] = publicCdnHeader;
      respHeaders['Vercel-CDN-Cache-Control'] = publicCdnHeader;
    } else if (isCacheablePublic) {
      // Hybrid endpoints (guest vs signed-in on same URL): allow browser cache keyed by Vary: Authorization,
      // but never share a public Vercel Edge cache across anonymous and authenticated requests.
      respHeaders['Cache-Control'] = 'private, max-age=60';
    } else {
      respHeaders['Cache-Control'] = 'private, no-store';
    }

    if (upstream.status >= 300 && upstream.status < 400 && location) {
      return new Response(null, {
        status: upstream.status,
        headers: respHeaders,
      });
    }

    const buffer = await upstream.arrayBuffer();
    return new Response(buffer, {
      status: upstream.status,
      headers: respHeaders,
    });
  } catch {
    return new Response(JSON.stringify({ detail: fallbackErrorMessage }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
    });
  }
}

export function createFastApiProxyHandler(servicePrefix, fallbackErrorMessage) {
  return async function handler(request, context) {
    return forwardToFastApi(request, context, servicePrefix, fallbackErrorMessage);
  };
}
