-- Phase 17 [LOW-01, LOW-03]:
-- 1. Revoke PUBLIC and anon EXECUTE on remaining SECURITY DEFINER RPCs & triggers.
-- 2. Pre-validate avatar_url inside handle_new_user() before CHECK constraint.
-- 3. Widen Google OAuth avatar shard regex to lh[3-6].googleusercontent.com.

-- ============================================================================
-- 1. Revoke PUBLIC and anon EXECUTE on remaining RPCs & triggers [LOW-01]
-- ============================================================================

REVOKE ALL ON FUNCTION public.cast_suggestion_vote(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cast_suggestion_vote(uuid, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_review(text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_review(text, uuid, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_suggestion(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_suggestion(text, text, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_fields() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_profile_insert_defaults() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_quest_claim_integrity() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Widen avatar_url allowlist to Google lh[3-6] shards & guard handle_new_user [LOW-03]
-- ============================================================================

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_avatar_url_allowlist_chk;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_avatar_url_allowlist_chk
  CHECK (
    avatar_url IS NULL
    OR (
      length(avatar_url) <= 512
      AND avatar_url ~ '^https://(uuzicvhytitmnccyonno\.supabase\.co/storage/v1/object/public/avatars/|lh[3-6]\.googleusercontent\.com/)'
    )
  );

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  random_disc text;
  handle text;
  raw_avatar text;
  safe_avatar text;
  adjectives text[] := array['Crimson', 'Neon', 'Shadow', 'Silent', 'Cosmic', 'Lunar', 'Solar', 'Astral', 'Midnight', 'Zen', 'Cyber', 'Crystal', 'Phantom', 'Hidden', 'Azure', 'Golden', 'Silver'];
  nouns text[] := array['Ronin', 'Samurai', 'Ninja', 'Kitsune', 'Dragon', 'Tiger', 'Kami', 'Oni', 'Tengu', 'Yokai', 'Otaku', 'Sensei', 'Senpai', 'Bushi', 'Kage', 'Neko'];
BEGIN
  random_disc := lpad(floor(random() * 10000)::text, 4, '0');
  handle := adjectives[1 + (floor(random() * array_length(adjectives, 1))::int)] || nouns[1 + (floor(random() * array_length(nouns, 1))::int)];
  raw_avatar := NULLIF(btrim(new.raw_user_meta_data->>'avatar_url'), '');

  IF raw_avatar IS NOT NULL
     AND length(raw_avatar) <= 512
     AND raw_avatar ~ '^https://(uuzicvhytitmnccyonno\.supabase\.co/storage/v1/object/public/avatars/|lh[3-6]\.googleusercontent\.com/)' THEN
    safe_avatar := raw_avatar;
  ELSE
    safe_avatar := NULL;
  END IF;

  INSERT INTO public.profiles (id, username, discriminator, avatar_url)
  VALUES (new.id, handle, random_disc, safe_avatar);
  RETURN new;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
