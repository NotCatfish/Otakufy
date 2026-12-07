import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

class ExportAccountRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'account-export',
      rateLimitMax: 5,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: false,
    });
  }

  async execute(_request, ctx) {
    const { user, userClient } = ctx;
    const activeBatchesPromise = process.env.SUPABASE_SERVICE_ROLE_KEY
      ? this.getSupabaseAdmin()
          .from('user_active_batches')
          .select('mode_key, active_ids, seen_ids, batch_issued_at, updated_at')
          .eq('user_id', user.id)
          .not('mode_key', 'like', 'quiz_receipt:%')
      : Promise.resolve({ data: [], error: null });

    const [
      profileRes,
      sessionsRes,
      srsRes,
      progressRes,
      questsRes,
      friendshipsRes,
      suggestionsRes,
      suggestionVotesRes,
      activeBatchesRes,
      switchPassesRes,
    ] = await Promise.all([
      userClient.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      userClient.from('quiz_sessions').select('*').eq('user_id', user.id),
      userClient.from('srs_reviews').select('*').eq('user_id', user.id),
      userClient.from('user_item_progress').select('*').eq('user_id', user.id),
      userClient.from('user_active_quests').select('*').eq('user_id', user.id),
      userClient
        .from('friendships')
        .select('*')
        .or(`requester_id.eq.${user.id},addressee_id.eq.${user.id}`),
      userClient.from('suggestions').select('*').eq('user_id', user.id),
      userClient.from('suggestion_votes').select('*').eq('user_id', user.id),
      activeBatchesPromise,
      userClient.from('user_switch_passes').select('*').eq('user_id', user.id),
    ]);

    const queryErrors = [
      ['profiles', profileRes.error],
      ['quiz_sessions', sessionsRes.error],
      ['srs_reviews', srsRes.error],
      ['user_item_progress', progressRes.error],
      ['user_active_quests', questsRes.error],
      ['friendships', friendshipsRes.error],
      ['suggestions', suggestionsRes.error],
      ['suggestion_votes', suggestionVotesRes.error],
      ['user_active_batches', activeBatchesRes.error],
      ['user_switch_passes', switchPassesRes.error],
    ].filter(([, err]) => Boolean(err));

    if (queryErrors.length > 0) {
      console.error(
        'GDPR export incomplete due to query errors:',
        queryErrors.map(([table, err]) => `${table}: ${err.message}`)
      );
      return NextResponse.json(
        {
          success: false,
          error: 'Could not generate a complete data export right now. Please retry.',
        },
        { status: 502 }
      );
    }

    const sanitizedIdentities = Array.isArray(user.identities)
      ? user.identities.map((ident) => ({
          provider: ident?.provider || null,
          created_at: ident?.created_at || null,
          email: ident?.identity_data?.email || null,
        }))
      : [];

    const exportPayload = {
      exported_at: new Date().toISOString(),
      account: {
        id: user.id,
        email: user.email,
        secondary_email: user.app_metadata?.secondary_email || null,
        identities: sanitizedIdentities,
        created_at: user.created_at,
        terms_accepted_at: user.user_metadata?.terms_accepted_at || null,
        terms_version: user.user_metadata?.terms_version || null,
      },
      profile: profileRes.data || null,
      quiz_sessions: sessionsRes.data || [],
      srs_reviews: srsRes.data || [],
      user_item_progress: progressRes.data || [],
      user_active_quests: questsRes.data || [],
      friendships: friendshipsRes.data || [],
      suggestions: suggestionsRes.data || [],
      suggestion_votes: suggestionVotesRes.data || [],
      user_active_batches: activeBatchesRes.data || [],
      user_switch_passes: switchPassesRes.data || [],
    };

    return new NextResponse(JSON.stringify(exportPayload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="otakufy-data-export.json"',
        'Cache-Control': 'private, no-store',
      },
    });
  }
}

const route = new ExportAccountRoute();
export const GET = (req) => route.handle(req);
