-- Phase 4 Security Remediation (Round 6): MED-02 Secondary Email Global Exclusivity
-- Include auth.users.raw_app_meta_data->>'secondary_email' in check_email_in_use
-- and preserve strict service_role-only execution.

CREATE OR REPLACE FUNCTION public.check_email_in_use(
  target_email text,
  exclude_user_id uuid DEFAULT NULL::uuid
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE (
      lower(u.email) = lower(trim(target_email))
      OR lower(u.raw_app_meta_data->>'secondary_email') = lower(trim(target_email))
    )
      AND (exclude_user_id IS NULL OR u.id <> exclude_user_id)
  )
  OR EXISTS (
    SELECT 1
    FROM auth.identities i
    WHERE lower(i.identity_data->>'email') = lower(trim(target_email))
      AND (exclude_user_id IS NULL OR i.user_id <> exclude_user_id)
  );
$function$;

REVOKE ALL ON FUNCTION public.check_email_in_use(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_email_in_use(text, uuid) TO service_role;
