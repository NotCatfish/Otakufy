const PROXY_SECRET =
  process.env.PROXY_SHARED_SECRET ||
  (process.env.NODE_ENV === 'production' ? '' : 'otakufy-local-proxy-secret');
const API_BASE = (process.env.BACKEND_INTERNAL_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

function buildCleanForwardHeaders(request) {
  const fwd = request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || '127.0.0.1';
  const headers = {
    'x-proxy-secret': PROXY_SECRET,
    'x-forwarded-for': fwd.split(',')[0].trim(),
  };

  // Forward only raw Authorization token for cryptographic verification; never pass spoofable x-user-id
  const auth = request.headers.get('authorization');
  if (auth) {
    headers.Authorization = auth;
  }

  return headers;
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
  const url = new URL(request.url);
  const targetUrl = `${API_BASE}/api/v1/${servicePrefix}/${subPath}${url.search}`;

  try {
    const headers = buildCleanForwardHeaders(request);
    const isPublicGet = (request.method === 'GET' || request.method === 'HEAD') && !headers.Authorization;
    const init = {
      method: request.method,
      headers,
      redirect: 'manual',
    };

    if (!isPublicGet) {
      init.cache = 'no-store';
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      headers['Content-Type'] = 'application/json';
      init.body = await request.text();
    }

    const upstream = await fetch(targetUrl, init);
    const respHeaders = {};

    const contentType = upstream.headers.get('content-type');
    if (contentType) respHeaders['Content-Type'] = contentType;
    const location = upstream.headers.get('location');
    if (location) respHeaders.Location = location;
    const etag = upstream.headers.get('etag');
    if (etag) respHeaders.ETag = etag;

    const upstreamCache = upstream.headers.get('cache-control');
    if (isPublicGet && upstream.status >= 200 && upstream.status < 400 && upstreamCache && !upstreamCache.includes('no-store')) {
      const publicCdnHeader = 'public, s-maxage=300, stale-while-revalidate=86400';
      respHeaders['Cache-Control'] = 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400';
      respHeaders['CDN-Cache-Control'] = publicCdnHeader;
      respHeaders['Vercel-CDN-Cache-Control'] = publicCdnHeader;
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
