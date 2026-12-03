import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

const REAUTH_WINDOW_SECONDS = 900; // 15 minutes

function decodeJwtClaims(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function getLatestAuthTimestamp(claims) {
  if (!claims || typeof claims !== 'object') return 0;
  let latest = Number(claims.iat || 0);
  if (Array.isArray(claims.amr)) {
    for (const entry of claims.amr) {
      const ts = Number(entry?.timestamp || 0);
      if (ts > latest) latest = ts;
    }
  }
  return latest;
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
    const { user: currentUser, token, anonClient } = ctx;

    const { targetEmail, currentPassword, isOAuthVerified } = await request.json().catch(() => ({}));

    if (!targetEmail || !targetEmail.includes('@')) {
      return NextResponse.json({ success: false, error: 'Invalid target email' }, { status: 400 });
    }

    const cleanTargetEmail = targetEmail.toLowerCase().trim();

    if (currentUser.email.toLowerCase() === cleanTargetEmail) {
      return NextResponse.json({ success: false, error: 'New email must be different from current email.' }, { status: 400 });
    }

    const identities = Array.isArray(currentUser.identities) ? currentUser.identities : [];
    const providers = Array.isArray(currentUser.app_metadata?.providers) ? currentUser.app_metadata.providers : [];
    const hasPasswordIdentity = identities.some((i) => i.provider === 'email') || providers.includes('email');

    const claims = decodeJwtClaims(token);
    const nowSec = Math.floor(Date.now() / 1000);
    const latestAuthSec = getLatestAuthTimestamp(claims);
    const isFreshSession = latestAuthSec > 0 && (nowSec - latestAuthSec) <= REAUTH_WINDOW_SECONDS;

    const matchingGoogleIdentity = identities.find(
      (i) => i.provider === 'google' && String(i.identity_data?.email || '').toLowerCase().trim() === cleanTargetEmail
    );
    const isFreshOAuthLink = Boolean(isOAuthVerified && matchingGoogleIdentity && isFreshSession);

    if (hasPasswordIdentity && !isFreshOAuthLink) {
      if (!currentPassword || typeof currentPassword !== 'string') {
        return NextResponse.json(
          { success: false, error: 'Current password is required to change your email.' },
          { status: 401 }
        );
      }
      const { error: reauthError } = await anonClient.auth.signInWithPassword({
        email: currentUser.email,
        password: currentPassword,
      });
      if (reauthError) {
        return NextResponse.json(
          { success: false, error: 'Authentication failed. Incorrect current password.' },
          { status: 401 }
        );
      }
    } else if (!isFreshSession) {
      return NextResponse.json(
        {
          success: false,
          requiresReauth: true,
          error: 'Your session is too old for this sensitive action. Please sign in again with Google to confirm.',
        },
        { status: 401 }
      );
    }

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
