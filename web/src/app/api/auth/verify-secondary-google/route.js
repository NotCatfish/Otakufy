import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyGoogleIdentityExclusivity } from '@/lib/googleIdentity';

class VerifySecondaryGoogleRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'verify-secondary-google',
      rateLimitMax: 15,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(_request, ctx) {
    const { user } = ctx;
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json({ success: false, error: 'Verification service unavailable.' }, { status: 503 });
    }

    const admin = this.getSupabaseAdmin();
    const { data: freshRes, error: fetchErr } = await admin.auth.admin.getUserById(user.id);
    if (fetchErr || !freshRes?.user) {
      return NextResponse.json({ success: false, error: 'Could not verify user identities.' }, { status: 500 });
    }

    const freshUser = freshRes.user;
    const googleIdentity = (freshUser.identities || []).find((i) => i.provider === 'google');
    const googleEmail = String(googleIdentity?.identity_data?.email || '').trim().toLowerCase();

    if (!googleIdentity || !googleEmail) {
      return NextResponse.json({ success: true, connected: false });
    }

    const conflictRes = await verifyGoogleIdentityExclusivity({
      admin,
      userId: freshUser.id,
      primaryEmail: freshUser.email,
      googleIdentity,
      hasEmailIdentity: true,
      sameAccountError: 'Secondary Google account cannot be the same as your Primary email. Please choose a different Gmail.',
      inUseError: 'This Google email is already connected to another Otakufy account. Each email can only belong to one account.',
      checkRpcError: true,
    });
    if (conflictRes) return conflictRes;

    return NextResponse.json({ success: true, connected: true, googleEmail });
  }
}

export async function POST(request) {
  return new VerifySecondaryGoogleRoute().handle(request);
}
