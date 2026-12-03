import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

class CheckOAuthLoginRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'check-oauth-login',
      rateLimitMax: 20,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(_request, ctx) {
    const { user, userClient } = ctx;
    const { data: hasPwd, error: rpcErr } = await userClient.rpc('current_user_has_password');

    if (rpcErr) {
      return NextResponse.json(
        { success: false, allowed: false, error: 'Could not verify account status.' },
        { status: 500 }
      );
    }

    const identities = Array.isArray(user?.identities) ? user.identities : [];
    const hasEmailIdentity = identities.some((i) => i.provider === 'email');
    const hasGoogleIdentity = identities.some((i) => i.provider === 'google');

    if (hasPwd === true && hasEmailIdentity && hasGoogleIdentity) {
      return NextResponse.json({ success: true, allowed: true });
    }

    // Account has no primary password/email identity -> created via unlinked Google OAuth.
    const createdAtMs = user?.created_at ? new Date(user.created_at).getTime() : 0;
    const isFreshSignup = createdAtMs > 0 && Date.now() - createdAtMs < 5 * 60 * 1000;

    if (!hasPwd && !hasEmailIdentity && isFreshSignup && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      const admin = this.getSupabaseAdmin();
      await admin.auth.admin.deleteUser(user.id).catch(() => {});
    }

    return NextResponse.json(
      {
        success: false,
        allowed: false,
        error:
          'No Otakufy account is connected to this Google account. Please register with Email & Password first, then connect Google in your Profile.',
      },
      { status: 403 }
    );
  }
}

export async function POST(request) {
  return new CheckOAuthLoginRoute().handle(request);
}
