const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-proxy-secret',
  'x-supabase-auth',
  'apikey',
]);

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._-]+/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;

export function scrubSensitiveString(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(BEARER_RE, 'Bearer [REDACTED]')
    .replace(JWT_RE, '[REDACTED_JWT]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]');
}

function scrubObject(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 5) return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) =>
      typeof item === 'string' ? scrubSensitiveString(item) : scrubObject(item, depth + 1)
    );
  }
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const lower = k.toLowerCase();
    if (
      SENSITIVE_HEADER_KEYS.has(lower) ||
      lower.includes('password') ||
      lower.includes('secret') ||
      lower.includes('token') ||
      lower === 'email'
    ) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = scrubSensitiveString(v);
    } else if (v && typeof v === 'object') {
      out[k] = scrubObject(v, depth + 1);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function scrubSentryEvent(event) {
  if (!event || typeof event !== 'object') return event;

  if (event.user) {
    event.user = {
      id: event.user.id ? String(event.user.id).slice(0, 8) + '...' : undefined,
    };
  }

  if (event.request) {
    if (event.request.headers) {
      event.request.headers = scrubObject(event.request.headers);
    }
    if (typeof event.request.url === 'string') {
      event.request.url = scrubSensitiveString(event.request.url.split('?')[0]);
    }
    if (event.request.query_string) {
      event.request.query_string = '[REDACTED]';
    }
    if (event.request.data) {
      event.request.data = scrubObject(event.request.data);
    }
  }

  if (event.extra) {
    event.extra = scrubObject(event.extra);
  }

  if (Array.isArray(event.breadcrumbs)) {
    event.breadcrumbs = event.breadcrumbs.map((b) => ({
      ...b,
      message: scrubSensitiveString(b?.message),
      data: b?.data ? scrubObject(b.data) : undefined,
    }));
  }

  if (event.message) {
    event.message = scrubSensitiveString(event.message);
  }

  return event;
}
