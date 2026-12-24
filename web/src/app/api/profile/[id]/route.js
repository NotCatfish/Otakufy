import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req, context) {
  const api = new BaseApiRoute({
    actionName: 'public-profile',
    rateLimitMax: 60,
    rateLimitWindow: 60_000,
    verifyCsrf: false,
  });

  const rateErr = await api.applyRateLimit(req);
  if (rateErr) return rateErr;

  const params = await context?.params;
  const targetId = String(params?.id || '').trim();
  if (!UUID_RE.test(targetId)) {
    return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
  }

  try {
    const admin = api.getSupabaseAdmin();
    // Strictly filter privacy_setting = 'public' because service_role bypasses RLS/RPC privacy checks.
    const { data: profile, error } = await admin
      .from('profiles')
      .select('id, username, avatar_url, level, xp, streak, last_active, privacy_setting, jlpt_rank')
      .eq('id', targetId)
      .eq('privacy_setting', 'public')
      .maybeSingle();

    if (error) {
      console.error('Public profile query error:', error.message || error);
      return NextResponse.json({ error: 'Profile lookup failed' }, { status: 500 });
    }

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    let overallAccuracy = null;
    const { data: statsRows } = await admin
      .from('user_study_stats')
      .select('attempts, correct')
      .eq('user_id', targetId);

    if (Array.isArray(statsRows) && statsRows.length > 0) {
      let totalAttempts = 0;
      let totalCorrect = 0;
      for (const row of statsRows) {
        totalAttempts += Number(row?.attempts) || 0;
        totalCorrect += Number(row?.correct) || 0;
      }
      if (totalAttempts > 0) {
        overallAccuracy = Math.round((totalCorrect * 1000) / totalAttempts) / 10;
      }
    }

    const lastActiveMs = profile.last_active ? Date.parse(profile.last_active) : NaN;
    const effectiveStreak =
      Number.isFinite(lastActiveMs) && Date.now() - lastActiveMs <= 86400000
        ? (profile.streak || 0)
        : 0;

    return NextResponse.json(
      {
        profile: {
          ...profile,
          streak: effectiveStreak,
          overall_accuracy: overallAccuracy,
        },
      },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
    );
  } catch (err) {
    console.error('Public profile route error:', err?.message || err);
    return NextResponse.json({ error: 'Profile lookup failed' }, { status: 500 });
  }
}
