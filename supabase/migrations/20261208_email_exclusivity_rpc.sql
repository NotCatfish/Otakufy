-- Enforce global email exclusivity across auth.users.email and auth.identities.identity_data->>'email'.
-- Ensures one email can never belong to two different user rows.

CREATE OR REPLACE FUNCTION public.check_email_in_use(
  target_email text,
  exclude_user_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE lower(u.email) = lower(trim(target_email))
      AND (exclude_user_id IS NULL OR u.id <> exclude_user_id)
  )
  OR EXISTS (
    SELECT 1
    FROM auth.identities i
    WHERE lower(i.identity_data->>'email') = lower(trim(target_email))
      AND (exclude_user_id IS NULL OR i.user_id <> exclude_user_id)
  );
$$;

REVOKE ALL ON FUNCTION public.check_email_in_use(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_email_in_use(text, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.unlink_conflicting_google_identity(
  target_user_id uuid,
  target_identity_id uuid
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM auth.identities
  WHERE id = target_identity_id
    AND user_id = target_user_id
    AND provider = 'google';
$$;

REVOKE ALL ON FUNCTION public.unlink_conflicting_google_identity(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unlink_conflicting_google_identity(uuid, uuid) TO service_role;
