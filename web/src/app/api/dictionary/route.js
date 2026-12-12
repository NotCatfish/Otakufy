import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

const ALLOWED_LEVELS = new Set(['All', 'Unrated', 'N5', 'N4', 'N3', 'N2', 'N1']);
const ITEMS_PER_PAGE = 24;

export async function GET(req) {
  const api = new BaseApiRoute({
    actionName: 'dictionary-search',
    rateLimitMax: 60,
    rateLimitWindow: 60_000,
    verifyCsrf: false,
  });

  const rateErr = await api.applyRateLimit(req);
  if (rateErr) return rateErr;

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get('q') || '').trim().slice(0, 64);
  const rawLevel = (searchParams.get('level') || 'All').trim();
  const level = ALLOWED_LEVELS.has(rawLevel) ? rawLevel : 'All';
  const rawPage = Number.parseInt(searchParams.get('page') || '0', 10);
  const maxPage = q ? 40 : 20;
  const page = Number.isFinite(rawPage) && rawPage >= 0 ? Math.min(rawPage, maxPage) : 0;

  try {
    const admin = api.getSupabaseAdmin();
    const { data, error } = await admin.rpc('search_dictionary_v2', {
      query_text: q,
      jlpt_filter: level,
      offset_num: page * ITEMS_PER_PAGE,
      limit_num: ITEMS_PER_PAGE,
    });

    if (error) {
      console.error('Dictionary search RPC error:', error.message || error);
      return NextResponse.json({ error: 'Dictionary search failed' }, { status: 500 });
    }

    return NextResponse.json(
      { items: Array.isArray(data) ? data : [], page, pageSize: ITEMS_PER_PAGE },
      { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } }
    );
  } catch (err) {
    console.error('Dictionary search route error:', err?.message || err);
    return NextResponse.json({ error: 'Dictionary search failed' }, { status: 500 });
  }
}
