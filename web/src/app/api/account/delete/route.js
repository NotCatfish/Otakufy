import { NextResponse } from 'next/server';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { timingSafeEqualHex, verifyDeletionToken } from '@/lib/deletionToken';
import { recordTokenRevocation } from '@/lib/rateLimit';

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

    const { user } = ctx;
    const body = await request.json().catch(() => ({}));

    if (body?.acknowledgedPermanentLoss !== true) {
      return NextResponse.json(
        { success: false, error: 'Explicit confirmation of permanent data loss is required.' },
        { status: 400 }
      );
    }

    const tokenCheck = verifyDeletionToken(body?.deletionToken, user.id);
    if (!tokenCheck.valid) {
      return NextResponse.json(
        { success: false, error: tokenCheck.reason },
        { status: 401 }
      );
    }

    const admin = this.getSupabaseAdmin();
    const { data: freshUserRes, error: freshErr } = await admin.auth.admin.getUserById(user.id);
    if (freshErr || !freshUserRes?.user) {
      return NextResponse.json(
        { success: false, error: 'Could not verify account deletion state.' },
        { status: 500 }
      );
    }

    const pendingDelete = freshUserRes.user.app_metadata?.pending_delete;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !pendingDelete ||
      typeof pendingDelete.exp !== 'number' ||
      pendingDelete.exp < nowSec ||
      !timingSafeEqualHex(tokenCheck.nonceHash, pendingDelete.hash)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: 'This deletion verification link has expired or already been used. Please request a new one.',
        },
        { status: 401 }
      );
    }

    // Consume pending_delete immediately so the token cannot be replayed
    const existingAppMeta = freshUserRes.user.app_metadata || {};
    await admin.auth.admin
      .updateUserById(user.id, {
        app_metadata: { ...existingAppMeta, pending_delete: null },
      })
      .catch(() => {});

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

    await recordTokenRevocation(user.id);

    return NextResponse.json({
      success: true,
      message: 'Account and associated user data deleted.',
    });
  }
}

const route = new DeleteAccountRoute();
export const POST = (req) => route.handle(req);
