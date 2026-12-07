import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { isValidUsername } from '@/lib/sanitize';
import { verifyTurnstileToken } from '@/lib/turnstile';

class CheckUsernameRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'check-username',
      rateLimitMax: 5,
      rateLimitWindow: 600_000,
      requireAuth: false,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(request) {
    const body = await request.json().catch(() => ({}));
    const cleanUsername = typeof body?.username === 'string' ? body.username.trim() : '';

    if (!isValidUsername(cleanUsername)) {
      return NextResponse.json(
        {
          success: false,
          available: false,
          error: 'Username must be 3-20 characters using only letters, numbers, underscores (_), or periods (.).',
        },
        { status: 400 }
      );
    }

    const turnstileCheck = await verifyTurnstileToken(body?.turnstileToken, request);
    if (!turnstileCheck.ok) {
      return NextResponse.json(
        { success: false, available: false, error: turnstileCheck.error },
        { status: turnstileCheck.status || 403 }
      );
    }

    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json({ success: true, available: true });
    }

    const admin = this.getSupabaseAdmin();
    const { data: available, error: rpcErr } = await admin.rpc('check_username_available', {
      p_username: cleanUsername,
    });

    if (rpcErr) {
      return NextResponse.json(
        { success: false, available: false, error: 'Could not verify username availability right now.' },
        { status: 500 }
      );
    }

    if (available !== true) {
      return NextResponse.json(
        {
          success: false,
          available: false,
          error: 'This username is already taken. Please choose another.',
        },
        { status: 409 }
      );
    }

    return NextResponse.json({ success: true, available: true });
  }
}

export async function POST(request) {
  return new CheckUsernameRoute().handle(request);
}
