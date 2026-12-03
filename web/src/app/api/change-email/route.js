import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyRecentReauth } from '@/lib/reauth';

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
    const { user: currentUser, token, anonClient } = ctx;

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
      currentPassword,
      isOAuthVerified,
      cleanTargetEmail,
    });
    if (reauthFailure) return reauthFailure;

    const gotrueRes = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'apikey': process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ email: cleanTargetEmail })
    });

    const updatedData = await gotrueRes.json();
    if (!gotrueRes.ok) {
      throw new Error(`Email dispatch failed: ${updatedData.msg || updatedData.message || 'Unknown error'}`);
    }

    const verificationMessage = `Verification Mail Sent! We've dispatched a confirmation link to ${cleanTargetEmail}. Check your primary inbox (or spam/promotions folder) to confirm your new address.`;

    return NextResponse.json({
      success: true,
      instant: false,
      message: verificationMessage,
    });
  }
}

const route = new ChangeEmailRoute();
export const POST = (req) => route.handle(req);
