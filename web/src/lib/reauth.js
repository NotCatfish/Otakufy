import { NextResponse } from 'next/server.js';

export function decodeJwtClaims(token) {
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

export function getLatestAuthTimestamp(claims) {
  if (!claims || typeof claims !== 'object') return 0;
  let latestInteractive = 0;
  if (Array.isArray(claims.amr)) {
    for (const entry of claims.amr) {
      const method = String(entry?.method || '').toLowerCase();
      if (method === 'refresh') continue;
      const ts = Number(entry?.timestamp || 0);
      if (ts > latestInteractive) latestInteractive = ts;
    }
  }
  if (latestInteractive > 0) return latestInteractive;
  return 0;
}

export function getLatestAuthTimestampByMethod(claims, allowedMethods) {
  if (!claims || typeof claims !== 'object' || !Array.isArray(claims.amr)) return 0;
  let latest = 0;
  for (const entry of claims.amr) {
    const method = String(entry?.method || '').toLowerCase();
    if (!allowedMethods.has(method)) continue;
    const ts = Number(entry?.timestamp || 0);
    if (ts > latest) latest = ts;
  }
  return latest;
}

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
  allowFreshOAuth = false,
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
  const latestOAuthSec = getLatestAuthTimestampByMethod(claims, new Set(['oauth']));
  const isFreshSession = latestAuthSec > 0 && nowSec - latestAuthSec <= REAUTH_WINDOW_SECONDS;
  const isFreshOAuthSession = latestOAuthSec > 0 && nowSec - latestOAuthSec <= REAUTH_WINDOW_SECONDS;

  const matchingGoogleIdentity = cleanTargetEmail
    ? identities.find(
        (i) =>
          i.provider === 'google' &&
          String(i.identity_data?.email || '').toLowerCase().trim() === cleanTargetEmail
      )
    : identities.find((i) => i.provider === 'google');

  const isFreshOAuthLink = Boolean(allowFreshOAuth && matchingGoogleIdentity && isFreshOAuthSession);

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
