-- Phase 28: Authoritative password-presence check & cleanup of passwordless ghost email identities.

CREATE OR REPLACE FUNCTION public.current_user_has_password()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    (
      SELECT (u.encrypted_password IS NOT NULL AND u.encrypted_password <> '')
      FROM auth.users u
      WHERE u.id = auth.uid()
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.current_user_has_password() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_has_password() TO authenticated, service_role;

-- Clean up any ghost 'email' identity on OAuth-only accounts that have no encrypted_password.
DELETE FROM auth.identities i
USING auth.users u
WHERE i.user_id = u.id
  AND i.provider = 'email'
  AND (u.encrypted_password IS NULL OR u.encrypted_password = '')
  AND EXISTS (
    SELECT 1 FROM auth.identities o
    WHERE o.user_id = u.id AND o.provider <> 'email'
  );

UPDATE auth.users u
SET raw_app_meta_data = jsonb_set(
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
      'email'
    )
  )
)
WHERE (u.encrypted_password IS NULL OR u.encrypted_password = '')
  AND EXISTS (
    SELECT 1 FROM auth.identities o
    WHERE o.user_id = u.id AND o.provider <> 'email'
  );
