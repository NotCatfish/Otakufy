import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { verifyRecentReauth } from '@/lib/reauth';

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

  async execute(request, ctx) {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { success: false, error: 'Account deletion service unavailable.' },
        { status: 503 }
      );
    }

    const { user, token, anonClient } = ctx;
    const body = await request.json().catch(() => ({}));
    const reauthFailure = await verifyRecentReauth({
      currentUser: user,
      token,
      anonClient,
      currentPassword: body?.currentPassword,
      isOAuthVerified: false,
      cleanTargetEmail: null,
    });
    if (reauthFailure) return reauthFailure;

    const admin = this.getSupabaseAdmin();

    // Best-effort cleanup of user avatar objects (both folder-scoped and legacy prefix)
    try {
      const paths = new Set();
      const { data: folderFiles } = await admin.storage.from('avatars').list(user.id);
      if (Array.isArray(folderFiles)) {
        folderFiles.forEach((f) => paths.add(`${user.id}/${f.name}`));
      }

      const { data: profileRow } = await admin
        .from('profiles')
        .select('avatar_url')
        .eq('id', user.id)
        .maybeSingle();
      const avatarUrl = profileRow?.avatar_url || '';
      const marker = '/storage/v1/object/public/avatars/';
      if (avatarUrl.includes(marker)) {
        const legacyPath = decodeURIComponent(avatarUrl.split(marker)[1].split('?')[0]);
        if (legacyPath && legacyPath.startsWith(user.id)) {
          paths.add(legacyPath);
        }
      }

      if (paths.size > 0) {
        await admin.storage.from('avatars').remove(Array.from(paths));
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
