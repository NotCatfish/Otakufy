import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyRecentReauth } from '@/lib/reauth';
import { recordTokenRevocation } from '@/lib/rateLimit';

class RemovePasswordRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'remove-password',
      rateLimitMax: 5,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(request, ctx) {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { success: false, error: 'Password removal service unavailable.' },
        { status: 503 }
      );
    }

    const { user, token, anonClient, userClient } = ctx;
    const body = await request.json().catch(() => ({}));
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';

    if (!currentPassword) {
      return NextResponse.json(
        { success: false, error: 'Current password is required to remove password login.' },
        { status: 400 }
      );
    }

    const identities = Array.isArray(user?.identities) ? user.identities : [];
    const hasOtherProvider = identities.some((i) => i.provider && i.provider !== 'email');
    if (!hasOtherProvider) {
      return NextResponse.json(
        {
          success: false,
          error: 'Cannot remove your only login method. Connect Google OAuth first.',
        },
        { status: 400 }
      );
    }

    const reauthFailure = await verifyRecentReauth({
      currentUser: user,
      token,
      anonClient,
      userClient,
      currentPassword,
    });
    if (reauthFailure) return reauthFailure;

    const admin = this.getSupabaseAdmin();
    const { error: rpcError } = await admin.rpc('remove_user_password', {
      target_user_id: user.id,
    });

    if (rpcError) {
      const msg = String(rpcError.message || '').toLowerCase();
      if (msg.includes('only login method')) {
        return NextResponse.json(
          {
            success: false,
            error: 'Cannot remove your only login method. Connect Google OAuth first.',
          },
          { status: 400 }
        );
      }
      console.error('Remove password RPC failed:', rpcError.message);
      return NextResponse.json(
        { success: false, error: 'Could not remove password login right now.' },
        { status: 500 }
      );
    }

    const { data: freshUserData } = await admin.auth.admin.getUserById(user.id).catch(() => ({ data: null }));
    const existingAppMeta = freshUserData?.user?.app_metadata || {};
    await admin.auth.admin
      .updateUserById(user.id, {
        app_metadata: {
          ...existingAppMeta,
          email_first_verified: true,
          password_removed: true,
        },
      })
      .catch(() => {});

    await recordTokenRevocation(user.id, token);

    return NextResponse.json({
      success: true,
      message: 'Password login removed. Google OAuth remains your active login method.',
    });
  }
}

const route = new RemovePasswordRoute();
export const POST = (req) => route.handle(req);
