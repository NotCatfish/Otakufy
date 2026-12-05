import { NextResponse } from 'next/server';
import { createClient } from '@/features/auth/backend/supabaseServer';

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

function resolveSafeNextPath(rawNext, rawRedirectTo, origin, type) {
  const fallback = getDefaultNextForType(type);

  if (rawNext && typeof rawNext === 'string' && rawNext.startsWith('/') && !rawNext.startsWith('//')) {
    return rawNext;
  }

  if (rawRedirectTo && typeof rawRedirectTo === 'string') {
    if (rawRedirectTo.startsWith('/') && !rawRedirectTo.startsWith('//')) {
      return rawRedirectTo;
    }
    try {
      const parsed = new URL(rawRedirectTo);
      if (parsed.origin === origin) {
        return `${parsed.pathname}${parsed.search}`;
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

  const forwardedHost = request.headers.get('x-forwarded-host');
  const isLocal = process.env.NODE_ENV !== 'production';
  const origin = !isLocal && forwardedHost ? `https://${forwardedHost}` : request.nextUrl.origin;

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
