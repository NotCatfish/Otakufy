import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyGoogleIdentityExclusivity } from '@/lib/googleIdentity';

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
    const googleIdentity = identities.find((i) => i.provider === 'google');
    const hasGoogleIdentity = Boolean(googleIdentity);

    if (process.env.SUPABASE_SERVICE_ROLE_KEY && googleIdentity) {
      const admin = this.getSupabaseAdmin();
      const conflictRes = await verifyGoogleIdentityExclusivity({
        admin,
        userId: user.id,
        primaryEmail: user?.email,
        googleIdentity,
        hasEmailIdentity,
        sameAccountError: 'Secondary Google account cannot be the same as your Primary email.',
        inUseError: 'This Google email is already connected to another Otakufy account.',
      });
      if (conflictRes) return conflictRes;

      let hasExistingProfile = false;
      const { data: profileRow } = await admin
        .from('profiles')
        .select('id')
        .eq('id', user.id)
        .maybeSingle();
      hasExistingProfile = Boolean(profileRow?.id);

      const isEmailFirstVerified = Boolean(user?.app_metadata?.email_first_verified);
      if (hasGoogleIdentity && ((hasPwd === true && hasEmailIdentity) || (isEmailFirstVerified && hasExistingProfile))) {
        if (!isEmailFirstVerified) {
          await admin.auth.admin
            .updateUserById(user.id, {
              app_metadata: { ...(user.app_metadata || {}), email_first_verified: true },
            })
            .catch(() => {});
        }
        return NextResponse.json({ success: true, allowed: true });
      }
    } else if (hasPwd === true && hasEmailIdentity && hasGoogleIdentity) {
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
