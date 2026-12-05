import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyRecentReauth } from '@/lib/reauth';
import { maskEmail } from '@/lib/maskEmail';
import {
  DELETION_TOKEN_TTL_SECONDS,
  mintDeletionToken,
  resolveAllowedAppOrigin,
} from '@/lib/deletionToken';

class DeleteAccountRequestRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'account-delete-request',
      rateLimitMax: 3,
      rateLimitWindow: 600_000,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(request, ctx) {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { success: false, error: 'Account deletion service unavailable.' },
        { status: 503 }
      );
    }

    const { user, token, anonClient, userClient } = ctx;
    const body = await request.json().catch(() => ({}));

    if (String(body?.confirmText || '').trim() !== 'DELETE') {
      return NextResponse.json(
        { success: false, error: 'Please type DELETE to confirm account deletion.' },
        { status: 400 }
      );
    }

    const reauthFailure = await verifyRecentReauth({
      currentUser: user,
      token,
      anonClient,
      userClient,
      currentPassword: body?.currentPassword,
      isOAuthVerified: false,
      cleanTargetEmail: null,
    });
    if (reauthFailure) return reauthFailure;

    if (!user?.email) {
      return NextResponse.json(
        { success: false, error: 'No verified email address is attached to this account.' },
        { status: 400 }
      );
    }

    const admin = this.getSupabaseAdmin();
    const { token: deletionToken, nonceHash, exp } = mintDeletionToken(
      user.id,
      DELETION_TOKEN_TTL_SECONDS
    );

    const { data: freshUserRes, error: fetchErr } = await admin.auth.admin.getUserById(user.id);
    if (fetchErr || !freshUserRes?.user) {
      return NextResponse.json(
        { success: false, error: 'Could not verify account state.' },
        { status: 500 }
      );
    }

    const existingAppMeta = freshUserRes.user.app_metadata || {};
    const { error: metaErr } = await admin.auth.admin.updateUserById(user.id, {
      app_metadata: {
        ...existingAppMeta,
        pending_delete: {
          hash: nonceHash,
          exp,
        },
      },
    });
    if (metaErr) {
      console.error('Failed to store pending deletion state:', metaErr.message);
      return NextResponse.json(
        { success: false, error: 'Could not initiate deletion verification.' },
        { status: 500 }
      );
    }

    const appOrigin = resolveAllowedAppOrigin(request);
    const emailRedirectTo = `${appOrigin}/profile?confirm_delete=${encodeURIComponent(deletionToken)}`;

    const { error: otpError } = await anonClient.auth.signInWithOtp({
      email: user.email,
      options: {
        shouldCreateUser: false,
        emailRedirectTo,
      },
    });

    if (otpError) {
      await admin.auth.admin
        .updateUserById(user.id, {
          app_metadata: { ...existingAppMeta, pending_delete: null },
        })
        .catch(() => {});

      const msg = String(otpError.message || '').toLowerCase();
      const status = otpError.status === 429 || msg.includes('rate limit') ? 429 : 502;
      return NextResponse.json(
        {
          success: false,
          error:
            status === 429
              ? 'Email rate limit reached. Please wait a few minutes before requesting another deletion link.'
              : 'Could not send deletion verification email right now. Please try again.',
        },
        { status }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Verification email sent to ${maskEmail(user.email)}. Click the link in your inbox to confirm permanent deletion.`,
    });
  }
}

const route = new DeleteAccountRequestRoute();
export const POST = (req) => route.handle(req);
