import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyRecentReauth } from '@/lib/reauth';

class ChangePasswordRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'change-password',
      rateLimitMax: 5,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(request, ctx) {
    const { user: currentUser, token, anonClient, userClient } = ctx;
    const body = await request.json().catch(() => ({}));
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';

    if (
      newPassword.length < 8 ||
      !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) ||
      !/\d/.test(newPassword) ||
      !/[^A-Za-z0-9]/.test(newPassword)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: 'Password must be at least 8 characters and include uppercase, lowercase, a number, and a symbol.',
        },
        { status: 400 }
      );
    }

    const reauthFailure = await verifyRecentReauth({
      currentUser,
      token,
      anonClient,
      userClient,
      currentPassword,
      isOAuthVerified: false,
      cleanTargetEmail: null,
    });
    if (reauthFailure) return reauthFailure;

    const gotrueRes = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ password: newPassword }),
    });

    const updatedData = await gotrueRes.json().catch(() => ({}));
    if (!gotrueRes.ok) {
      const rawMsg = String(updatedData?.msg || updatedData?.message || '');
      const friendlyMsg = rawMsg.toLowerCase().includes('should contain')
        ? 'Password must be at least 8 characters and include uppercase, lowercase, a number, and a symbol.'
        : rawMsg || 'Could not update password right now.';
      return NextResponse.json(
        { success: false, error: friendlyMsg },
        { status: gotrueRes.status >= 400 && gotrueRes.status < 500 ? gotrueRes.status : 502 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Password updated successfully.',
    });
  }
}

const route = new ChangePasswordRoute();
export const POST = (req) => route.handle(req);
