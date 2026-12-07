-- Phase 29: Atomic server-side password removal locked strictly to service_role,
-- enforcing that at least one non-email OAuth identity remains active.

CREATE OR REPLACE FUNCTION public.remove_user_password(target_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.identities
    WHERE user_id = target_user_id AND provider <> 'email'
  ) THEN
    RAISE EXCEPTION 'Cannot remove your only login method.';
  END IF;

  DELETE FROM auth.identities
  WHERE user_id = target_user_id AND provider = 'email';

  UPDATE auth.users u
  SET
    encrypted_password = NULL,
    raw_app_meta_data = jsonb_set(
      jsonb_set(
        COALESCE(u.raw_app_meta_data, '{}'::jsonb),
        '{providers}',
        COALESCE(
          (
            SELECT jsonb_agg(DISTINCT i.provider)
            FROM auth.identities i
            WHERE i.user_id = u.id
          ),
          '[]'::jsonb
        )
      ),
      '{provider}',
      to_jsonb(
        COALESCE(
          (
            SELECT i.provider
            FROM auth.identities i
            WHERE i.user_id = u.id
            ORDER BY i.created_at ASC
            LIMIT 1
          ),
          'google'
        )
      )
    )
  WHERE u.id = target_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_user_password(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_user_password(uuid) TO service_role;
