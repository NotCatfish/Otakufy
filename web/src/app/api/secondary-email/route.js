import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyRecentReauth } from '@/lib/reauth';
import { escapeHtml, isValidEmail } from '@/lib/sanitize';
import {
  DELETION_TOKEN_TTL_SECONDS,
  mintDeletionToken,
  resolveAllowedAppOrigin,
  timingSafeEqualHex,
  verifyDeletionToken,
} from '@/lib/deletionToken';

class SecondaryEmailRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'secondary-email',
      rateLimitMax: 5,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(request, ctx) {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { success: false, error: 'Secondary email service unavailable.' },
        { status: 503 }
      );
    }

    const { user, token, anonClient, userClient } = ctx;
    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    const admin = this.getSupabaseAdmin();

    if (action === 'request') {
      const targetEmail = typeof body?.secondaryEmail === 'string' ? body.secondaryEmail.trim().toLowerCase() : '';
      if (!isValidEmail(targetEmail)) {
        return NextResponse.json(
          { success: false, error: 'Please enter a valid secondary email address.' },
          { status: 400 }
        );
      }
      if (targetEmail === String(user.email || '').toLowerCase()) {
        return NextResponse.json(
          { success: false, error: 'Secondary email cannot be the same as your Primary email.' },
          { status: 400 }
        );
      }

      const reauthFailure = await verifyRecentReauth({
        currentUser: user,
        token,
        anonClient,
        userClient,
        currentPassword: body?.currentPassword,
      });
      if (reauthFailure) return reauthFailure;

      if (!process.env.BREVO_API_KEY) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Direct secondary email verification requires BREVO_API_KEY in server env. Use "Connect Google OAuth" in this popup instead.',
          },
          { status: 503 }
        );
      }

      const { data: emailInUse, error: checkErr } = await admin.rpc('check_email_in_use', {
        target_email: targetEmail,
        exclude_user_id: user.id,
      });
      if (checkErr) {
        return NextResponse.json({ success: false, error: 'Could not verify email exclusivity right now.' }, { status: 500 });
      }
      if (emailInUse === true) {
        return NextResponse.json(
          { success: false, error: 'This email address is already linked to another Otakufy account.' },
          { status: 409 }
        );
      }

      const { token: verifyToken, nonceHash, exp } = mintDeletionToken(user.id, DELETION_TOKEN_TTL_SECONDS);
      const { data: freshUserRes } = await admin.auth.admin.getUserById(user.id);
      const existingAppMeta = freshUserRes?.user?.app_metadata || {};

      const { error: metaErr } = await admin.auth.admin.updateUserById(user.id, {
        app_metadata: {
          ...existingAppMeta,
          pending_secondary_email: { email: targetEmail, hash: nonceHash, exp },
        },
      });
      if (metaErr) {
        return NextResponse.json({ success: false, error: 'Could not initiate verification.' }, { status: 500 });
      }

      const origin = resolveAllowedAppOrigin(request);
      const verifyUrl = `${origin}/profile?confirm_secondary=${encodeURIComponent(verifyToken)}`;
      const senderEmail = process.env.BREVO_SENDER_EMAIL || 'noreply@otakufy.app';

      const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': process.env.BREVO_API_KEY,
        },
        body: JSON.stringify({
          sender: { name: 'Otakufy Security', email: senderEmail },
          to: [{ email: targetEmail }],
          subject: 'Confirm your Secondary Email on Otakufy',
          htmlContent: `<p>Click the link below to verify <strong>${escapeHtml(targetEmail)}</strong> as your secondary email on Otakufy (expires in 15 minutes):</p><p><a href="${verifyUrl}">Verify Secondary Email</a></p>`,
        }),
      });

      if (!brevoRes.ok) {
        return NextResponse.json(
          { success: false, error: 'Could not send verification email right now.' },
          { status: 502 }
        );
      }

      return NextResponse.json({
        success: true,
        message: `Verification email sent to ${targetEmail}. Open the link in that inbox to confirm.`,
      });
    }

    if (action === 'confirm') {
      const tokenCheck = verifyDeletionToken(body?.token, user.id);
      if (!tokenCheck.valid) {
        return NextResponse.json({ success: false, error: tokenCheck.reason }, { status: 401 });
      }

      const { data: freshUserRes } = await admin.auth.admin.getUserById(user.id);
      const existingAppMeta = freshUserRes?.user?.app_metadata || {};
      const pending = existingAppMeta.pending_secondary_email;
      const nowSec = Math.floor(Date.now() / 1000);

      if (
        !pending ||
        typeof pending.exp !== 'number' ||
        pending.exp < nowSec ||
        !timingSafeEqualHex(tokenCheck.nonceHash, pending.hash)
      ) {
        return NextResponse.json(
          { success: false, error: 'This secondary email verification link has expired or already been used.' },
          { status: 401 }
        );
      }

      const { data: confirmInUse, error: confirmCheckErr } = await admin.rpc('check_email_in_use', {
        target_email: String(pending.email || '').toLowerCase(),
        exclude_user_id: user.id,
      });
      if (confirmCheckErr) {
        return NextResponse.json({ success: false, error: 'Could not verify email exclusivity right now.' }, { status: 500 });
      }
      if (confirmInUse === true) {
        return NextResponse.json(
          { success: false, error: 'This email address is already linked to another Otakufy account.' },
          { status: 409 }
        );
      }

      const { error: updateErr } = await admin.auth.admin.updateUserById(user.id, {
        app_metadata: {
          ...existingAppMeta,
          pending_secondary_email: null,
          secondary_email: pending.email,
        },
      });
      if (updateErr) {
        return NextResponse.json({ success: false, error: 'Could not save verified secondary email.' }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        secondaryEmail: pending.email,
        message: `Secondary email ${pending.email} verified and saved.`,
      });
    }

    if (action === 'remove') {
      const reauthFailure = await verifyRecentReauth({
        currentUser: user,
        token,
        anonClient,
        userClient,
        currentPassword: body?.currentPassword,
      });
      if (reauthFailure) return reauthFailure;

      const { data: freshUserRes } = await admin.auth.admin.getUserById(user.id);
      const existingAppMeta = freshUserRes?.user?.app_metadata || {};
      await admin.auth.admin.updateUserById(user.id, {
        app_metadata: {
          ...existingAppMeta,
          pending_secondary_email: null,
          secondary_email: null,
        },
      });

      return NextResponse.json({
        success: true,
        message: 'Secondary email removed.',
      });
    }

    return NextResponse.json({ success: false, error: 'Unsupported action.' }, { status: 400 });
  }
}

const route = new SecondaryEmailRoute();
export const POST = (req) => route.handle(req);
