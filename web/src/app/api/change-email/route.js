import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyRecentReauth } from '@/lib/reauth';
import { resolveAllowedAppOrigin } from '@/lib/deletionToken';

function mapGoTrueEmailError(status, data) {
  const raw = String(
    `${data?.error_code || ''} ${data?.code || ''} ${data?.msg || ''} ${data?.message || ''} ${data?.error_description || ''}`
  ).toLowerCase();
  if (status === 429 || raw.includes('rate limit') || raw.includes('over_email_send_rate_limit')) {
    return {
      status: 429,
      error: 'Email rate limit reached. Please wait a few minutes before requesting another confirmation link.',
    };
  }
  if (
    raw.includes('email_exists') ||
    raw.includes('already') ||
    raw.includes('exists') ||
    raw.includes('registered')
  ) {
    return {
      status: 422,
      error:
        'This email address is already in use by another account. Please delete either account or use a different email address.',
    };
  }
  if (status >= 400 && status < 500) {
    return {
      status,
      error: data?.msg || data?.message || 'Could not dispatch email verification link.',
    };
  }
  return {
    status: 502,
    error: 'Email verification service is temporarily unavailable. Please try again shortly.',
  };
}

class ChangeEmailRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'change-email',
      rateLimitMax: 5,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: true
    });
  }

  async execute(request, ctx) {
    const { user: currentUser, token, anonClient, userClient } = ctx;

    const { targetEmail, currentPassword, isOAuthVerified } = await request.json().catch(() => ({}));

    if (!targetEmail || typeof targetEmail !== 'string' || !targetEmail.includes('@')) {
      return NextResponse.json({ success: false, error: 'Invalid target email' }, { status: 400 });
    }

    const cleanTargetEmail = targetEmail.toLowerCase().trim();

    if (currentUser.email.toLowerCase() === cleanTargetEmail) {
      return NextResponse.json({ success: false, error: 'New email must be different from current email.' }, { status: 400 });
    }

    const reauthFailure = await verifyRecentReauth({
      currentUser,
      token,
      anonClient,
      userClient,
      currentPassword,
      isOAuthVerified,
      cleanTargetEmail,
    });
    if (reauthFailure) return reauthFailure;

    if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
      const admin = this.getSupabaseAdmin();
      const { data: inUseElsewhere } = await admin.rpc('check_email_in_use', {
        target_email: cleanTargetEmail,
        exclude_user_id: currentUser.id,
      });
      if (inUseElsewhere === true) {
        return NextResponse.json(
          {
            success: false,
            error:
              'That email address is already associated with another Otakufy account. Please delete either account or use a different email address.',
          },
          { status: 409 }
        );
      }
    }

    const appOrigin = resolveAllowedAppOrigin(request);
    const redirectTo = `${appOrigin}/profile?email_change=step`;

    const gotrueRes = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user?redirect_to=${encodeURIComponent(redirectTo)}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'apikey': process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ email: cleanTargetEmail })
      }
    );

    const updatedData = await gotrueRes.json().catch(() => ({}));
    if (!gotrueRes.ok) {
      const mapped = mapGoTrueEmailError(gotrueRes.status, updatedData);
      return NextResponse.json({ success: false, error: mapped.error }, { status: mapped.status });
    }

    const verificationMessage = `Verification Mail Sent! We've dispatched confirmation links to BOTH ${currentUser.email} and ${cleanTargetEmail}. Confirm both inboxes to complete the change.`;

    return NextResponse.json({
      success: true,
      instant: false,
      pendingNewEmail: cleanTargetEmail,
      message: verificationMessage,
    });
  }
}

const route = new ChangeEmailRoute();
export const POST = (req) => route.handle(req);
