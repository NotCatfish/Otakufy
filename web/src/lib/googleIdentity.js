import { NextResponse } from 'next/server';

/**
 * Verify that a linked Google identity does not collide with the user's primary email
 * or belong to another Otakufy account, unlinking conflicting identities automatically.
 *
 * @returns {Promise<NextResponse | null>} A 409/500 response on conflict/error, or null when valid.
 */
export async function verifyGoogleIdentityExclusivity({
  admin,
  userId,
  primaryEmail,
  googleIdentity,
  hasEmailIdentity = true,
  sameAccountError = 'Secondary Google account cannot be the same as your Primary email.',
  inUseError = 'This Google email is already connected to another Otakufy account.',
  checkRpcError = false,
}) {
  if (!googleIdentity) return null;
  const googleEmail = String(googleIdentity?.identity_data?.email || '').trim().toLowerCase();
  const cleanPrimary = String(primaryEmail || '').trim().toLowerCase();

  if (hasEmailIdentity && cleanPrimary && googleEmail && googleEmail === cleanPrimary) {
    try {
      await admin.rpc('unlink_conflicting_google_identity', {
        target_user_id: userId,
        target_identity_id: googleIdentity.id,
      });
    } catch {
      // Ignore best-effort unlink error
    }
    return NextResponse.json(
      { success: false, allowed: false, conflict: true, error: sameAccountError },
      { status: 409 }
    );
  }

  if (googleEmail) {
    const { data: inUseElsewhere, error: rpcErr } = await admin.rpc('check_email_in_use', {
      target_email: googleEmail,
      exclude_user_id: userId,
    });
    if (checkRpcError && rpcErr) {
      return NextResponse.json(
        { success: false, error: 'Could not verify email exclusivity.' },
        { status: 500 }
      );
    }
    if (inUseElsewhere === true) {
      try {
        await admin.rpc('unlink_conflicting_google_identity', {
          target_user_id: userId,
          target_identity_id: googleIdentity.id,
        });
      } catch {
        // Ignore best-effort unlink error
      }
      return NextResponse.json(
        { success: false, allowed: false, conflict: true, error: inUseError },
        { status: 409 }
      );
    }
  }

  return null;
}
