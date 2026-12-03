import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

class DeleteAccountRoute extends BaseApiRoute {
  constructor() {
    super({
      actionName: 'account-delete',
      rateLimitMax: 5,
      requireAuth: true,
      requireAdmin: false,
      verifyCsrf: true,
    });
  }

  async execute(_request, ctx) {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { success: false, error: 'Account deletion service unavailable.' },
        { status: 503 }
      );
    }

    const { user } = ctx;
    const admin = this.getSupabaseAdmin();

    // Best-effort cleanup of user avatar objects (both folder-scoped and legacy prefix)
    try {
      const { data: folderFiles } = await admin.storage.from('avatars').list(user.id);
      if (Array.isArray(folderFiles) && folderFiles.length > 0) {
        const paths = folderFiles.map((f) => `${user.id}/${f.name}`);
        await admin.storage.from('avatars').remove(paths);
      }
    } catch (storageErr) {
      console.warn('Avatar cleanup warning during account delete:', storageErr);
    }

    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) {
      console.error('Account deletion failed:', error.message);
      return NextResponse.json(
        { success: false, error: 'Could not delete account at this time.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Account and associated user data deleted.',
    });
  }
}

const route = new DeleteAccountRoute();
export const POST = (req) => route.handle(req);
