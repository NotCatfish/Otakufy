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

  async execute(request, ctx) {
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

    const { anonClient: supabase } = ctx;

    // Execute ultra-lightweight ping query (fetches 1 profile ID just to keep PostgreSQL active)
    const start = Date.now();
    const { data, error } = await supabase
      .from('profiles')
      .select('id')
      .limit(1);

    const durationMs = Date.now() - start;

    if (error) {
      console.error("Keep-alive ping database error:", error.message);
      return NextResponse.json({ success: false, error: 'Database keep-alive ping failed.', duration_ms: durationMs }, { status: 502 });
    }

    return NextResponse.json({
      success: true,
      message: 'Supabase keep-alive ping executed successfully. Project active.',
      timestamp: new Date().toISOString(),
      duration_ms: durationMs,
      rows_checked: data?.length || 0
    });
  }
}

const route = new KeepAliveRoute();
export const GET = (req) => route.handle(req);
