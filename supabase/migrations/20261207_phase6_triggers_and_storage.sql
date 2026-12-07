-- Phase 6 Security Remediation (Round 6): Silent Bug #3 & INFO-04
-- 1. Drop redundant tr_protect_profile_fields trigger on public.profiles so explicit exceptions
--    from trg_protect_profile_progression_columns fire cleanly before any silent overwrite.
-- 2. Restrict avatars storage.objects SELECT policy to caller-owned folder (preserving public CDN URLs
--    while blocking cross-user storage.from('avatars').list() enumeration).

DROP TRIGGER IF EXISTS tr_protect_profile_fields ON public.profiles;

DROP POLICY IF EXISTS "Avatar images are publicly accessible." ON storage.objects;
DROP POLICY IF EXISTS "Users can list own avatars" ON storage.objects;
CREATE POLICY "Users can list own avatars"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (auth.uid())::text
  );
