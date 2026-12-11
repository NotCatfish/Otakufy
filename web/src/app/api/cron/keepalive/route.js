import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

/**
 * Automated Keep-Alive & Database Health Check Endpoint (`/api/cron/keepalive`)
 *
 * Security:
 * Fail-closed when CRON_SECRET is unset; requires constant-time Bearer token auth.
 */
class KeepAliveRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'keepalive',
      rateLimitMax: 10,
      requireAuth: false,
      requireAdmin: false,
      verifyCsrf: false
    });
  }

  async execute(request) {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return NextResponse.json({ success: false, error: 'Cron secret not configured.' }, { status: 503 });
    }

    const authHeader = request.headers.get('authorization') || '';
    const expectedHeader = `Bearer ${cronSecret}`;
    const authBuf = Buffer.from(authHeader, 'utf8');
    const expectedBuf = Buffer.from(expectedHeader, 'utf8');
    const isHeaderValid = authBuf.length === expectedBuf.length && crypto.timingSafeEqual(authBuf, expectedBuf);

    if (!isHeaderValid) {
      return NextResponse.json({ success: false, error: 'Unauthorized: Invalid or missing CRON_SECRET.' }, { status: 401 });
    }

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json({ success: false, error: 'Supabase admin credentials not configured.' }, { status: 503 });
    }

    const supabaseAdmin = this.getSupabaseAdmin();
    const backendUrl = (process.env.BACKEND_INTERNAL_URL || '').trim().replace(/\/+$/, '');

    const start = Date.now();
    const dbPromise = supabaseAdmin.from('profiles').select('id').limit(1);
    const rankPromise =
      typeof supabaseAdmin.rpc === 'function'
        ? Promise.resolve(supabaseAdmin.rpc('recalculate_badge_ranks')).catch(() => ({ error: null }))
        : Promise.resolve({ error: null });
    const apiPromise = backendUrl
      ? fetch(`${backendUrl}/api/v1/health/`, {
          method: 'GET',
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        })
          .then((res) => ({ configured: true, ok: res.ok, status: res.status }))
          .catch(() => ({ configured: true, ok: false, status: 0 }))
      : Promise.resolve({ configured: false, ok: true, status: null });

    const [{ data, error }, apiResult] = await Promise.all([dbPromise, apiPromise, rankPromise]);
    const durationMs = Date.now() - start;

    if (error) {
      console.error('Keep-alive ping database error:', error.message);
      return NextResponse.json(
        { success: false, error: 'Database keep-alive ping failed.', duration_ms: durationMs, backend: apiResult },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Supabase and backend keep-alive ping executed successfully.',
      timestamp: new Date().toISOString(),
      duration_ms: durationMs,
      rows_checked: data?.length || 0,
      backend: apiResult,
    });
  }
}

const route = new KeepAliveRoute();
export const GET = (req) => route.handle(req);
