import { NextResponse } from 'next/server';
import { decodeJwtClaims, getLatestAuthTimestamp } from './authClaims.js';

export const REAUTH_WINDOW_SECONDS = 900; // 15 minutes

/**
 * Verifies recent interactive authentication (password or fresh OAuth amr)
 * for sensitive account mutations such as email changes and account deletion.
 * Returns null when authorized, or a NextResponse(401) when re-auth fails.
 */
export async function verifyRecentReauth({
  currentUser,
  token,
  anonClient,
  userClient = null,
  currentPassword,
  isOAuthVerified = false,
  cleanTargetEmail = null,
}) {
  const identities = Array.isArray(currentUser?.identities) ? currentUser.identities : [];
  const providers = Array.isArray(currentUser?.app_metadata?.providers)
    ? currentUser.app_metadata.providers
    : [];
  const hasProviderEmail =
    identities.some((i) => i.provider === 'email') || providers.includes('email');

  let hasPasswordIdentity = hasProviderEmail;
  if (hasProviderEmail && userClient?.rpc) {
    const { data: rpcHasPwd, error: rpcErr } = await userClient.rpc('current_user_has_password');
    if (!rpcErr && typeof rpcHasPwd === 'boolean') {
      hasPasswordIdentity = rpcHasPwd;
    }
  }

  const claims = decodeJwtClaims(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const latestAuthSec = getLatestAuthTimestamp(claims);
  const isFreshSession = latestAuthSec > 0 && nowSec - latestAuthSec <= REAUTH_WINDOW_SECONDS;

  const matchingGoogleIdentity = cleanTargetEmail
    ? identities.find(
        (i) =>
          i.provider === 'google' &&
          String(i.identity_data?.email || '').toLowerCase().trim() === cleanTargetEmail
      )
    : identities.find((i) => i.provider === 'google');

  const isFreshOAuthLink = Boolean(isOAuthVerified && matchingGoogleIdentity && isFreshSession);

  if (hasPasswordIdentity && !isFreshOAuthLink) {
    if (!currentPassword || typeof currentPassword !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Current password is required to confirm this action.' },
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
    return null;
  }

  if (!isFreshSession) {
    return NextResponse.json(
      {
        success: false,
        requiresReauth: true,
        error: 'Your session is too old for this sensitive action. Please sign in again to confirm.',
      },
      { status: 401 }
    );
  }

  return null;
}
