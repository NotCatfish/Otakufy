import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

export async function GET(req) {
  const api = new BaseApiRoute({
    actionName: 'public-leaderboard',
    rateLimitMax: 60,
    rateLimitWindow: 60_000,
    verifyCsrf: false,
  });

  const rateErr = await api.applyRateLimit(req);
  if (rateErr) return rateErr;

  try {
    const admin = api.getSupabaseAdmin();
    const { data, error } = await admin
      .from('global_leaderboard')
      .select('id, username, avatar_url, level, xp, streak, jlpt_rank')
      .order('xp', { ascending: false })
      .limit(50);

    if (error) {
      console.error('Public leaderboard query error:', error.message || error);
      return NextResponse.json({ error: 'Leaderboard unavailable' }, { status: 500 });
    }

    const rows = Array.isArray(data)
      ? data.map((u, idx) => ({ ...u, rank: idx + 1 }))
      : [];

    return NextResponse.json(
      { leaderboard: rows },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
    );
  } catch (err) {
    console.error('Public leaderboard route error:', err?.message || err);
    return NextResponse.json({ error: 'Leaderboard unavailable' }, { status: 500 });
  }
}
