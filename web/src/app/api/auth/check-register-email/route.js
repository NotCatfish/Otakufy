import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class CheckRegisterEmailRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'check-register-email',
      rateLimitMax: 15,
      requireAuth: false,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(request) {
    const body = await request.json().catch(() => ({}));
    const cleanEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
      return NextResponse.json(
        { success: false, available: false, error: 'Please enter a valid email address.' },
        { status: 400 }
      );
    }

    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json({ success: true, available: true });
    }

    const admin = this.getSupabaseAdmin();
    const { data: inUse, error: rpcErr } = await admin.rpc('check_email_in_use', {
      target_email: cleanEmail,
      exclude_user_id: null,
    });

    if (rpcErr) {
      return NextResponse.json(
        { success: false, available: false, error: 'Could not verify email availability right now.' },
        { status: 500 }
      );
    }

    if (inUse === true) {
      return NextResponse.json(
        {
          success: false,
          available: false,
          error: 'An account with this email already exists. Please use the Login gateway instead.',
        },
        { status: 409 }
      );
    }

    return NextResponse.json({ success: true, available: true });
  }
}

export async function POST(request) {
  return new CheckRegisterEmailRoute().handle(request);
}
