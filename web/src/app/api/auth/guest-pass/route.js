import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyTurnstileToken } from '@/lib/turnstile';
import {
  GUEST_PASS_COOKIE_NAME,
  GUEST_PASS_TTL_SECONDS,
  mintGuestPassCookieValue,
} from '@/lib/guestPass';

class GuestPassRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'guest-pass',
      rateLimitMax: 20,
      rateLimitWindow: 600_000,
      requireAuth: false,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(request) {
    const body = await request.json().catch(() => ({}));
    const turnstileCheck = await verifyTurnstileToken(body?.turnstileToken, request);
    if (!turnstileCheck.ok) {
      return NextResponse.json(
        { success: false, error: turnstileCheck.error },
        { status: turnstileCheck.status || 403 }
      );
    }

    const tokenValue = mintGuestPassCookieValue(request, GUEST_PASS_TTL_SECONDS);
    if (!tokenValue) {
      return NextResponse.json(
        { success: false, error: 'Guest pass signing is not configured.' },
        { status: 503 }
      );
    }

    const isProd = process.env.NODE_ENV === 'production';
    const response = NextResponse.json(
      { success: true, expiresInSeconds: GUEST_PASS_TTL_SECONDS },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
    response.cookies.set(GUEST_PASS_COOKIE_NAME, tokenValue, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      maxAge: GUEST_PASS_TTL_SECONDS,
    });
    return response;
  }
}

export async function POST(request) {
  return new GuestPassRoute().handle(request);
}
