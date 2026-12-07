import { NextResponse } from 'next/server';
import { createClient } from '@/features/auth/backend/supabaseServer';
import { resolveAllowedAppOrigin } from '@/lib/deletionToken';

const ALLOWED_OTP_TYPES = new Set([
  'email',
  'signup',
  'recovery',
  'invite',
  'magiclink',
  'email_change',
]);

function getDefaultNextForType(type) {
  if (type === 'recovery') return '/login?reset=true';
  if (type === 'email_change') return '/profile?email_change=step';
  return '/';
}

function isSafeRelativeCandidate(rawPath, origin) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/') || rawPath.startsWith('//')) {
    return false;
  }
  if (rawPath.includes('\\') || /[\x00-\x1f\x7f]/.test(rawPath)) {
    return false;
  }
  try {
    const parsed = new URL(rawPath, origin);
    return parsed.origin === origin && parsed.pathname.startsWith('/');
  } catch {
    return false;
  }
}

function resolveSafeNextPath(rawNext, rawRedirectTo, origin, type) {
  const fallback = getDefaultNextForType(type);

  if (isSafeRelativeCandidate(rawNext, origin)) {
    const parsed = new URL(rawNext, origin);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }

  if (rawRedirectTo && typeof rawRedirectTo === 'string') {
    if (isSafeRelativeCandidate(rawRedirectTo, origin)) {
      const parsed = new URL(rawRedirectTo, origin);
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    try {
      const parsed = new URL(rawRedirectTo);
      if (parsed.origin === origin && !rawRedirectTo.includes('\\') && !/[\x00-\x1f\x7f]/.test(rawRedirectTo)) {
        return `${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
    } catch {
      // Ignore malformed redirect_to
    }
  }

  return fallback;
}

export async function GET(request) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  const rawNext = searchParams.get('next');
  const rawRedirectTo = searchParams.get('redirect_to');

  const origin = resolveAllowedAppOrigin(request);

  if (tokenHash && type && ALLOWED_OTP_TYPES.has(type)) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });

    if (!error) {
      const safePath = resolveSafeNextPath(rawNext, rawRedirectTo, origin, type);
      return NextResponse.redirect(`${origin}${safePath}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?auth_error=confirm_failed`);
}
