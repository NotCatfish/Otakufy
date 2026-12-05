-- Enforce strictly unique, Instagram-style usernames (case-insensitive) and require username at signup

-- 1. Case-insensitive unique index + format constraint on public.profiles.username
CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_uidx
  ON public.profiles (LOWER(username));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_username_format_chk;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_username_format_chk
  CHECK (username ~ '^[A-Za-z0-9_.]{3,20}$');

-- 2. Service-role availability check RPC (avoids exposing user rows to clients)
CREATE OR REPLACE FUNCTION public.check_username_available(p_username text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cleaned text;
BEGIN
  cleaned := btrim(COALESCE(p_username, ''));
  IF cleaned !~ '^[A-Za-z0-9_.]{3,20}$' THEN
    RETURN false;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE LOWER(username) = LOWER(cleaned)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_username_available(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_username_available(text) TO service_role;

-- 3. Require valid, unique username in handle_new_user() trigger on auth.users INSERT
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  handle text;
  raw_avatar text;
  safe_avatar text;
BEGIN
  handle := NULLIF(btrim(new.raw_user_meta_data->>'username'), '');

  IF handle IS NULL OR handle !~ '^[A-Za-z0-9_.]{3,20}$' THEN
    RAISE EXCEPTION 'A valid unique username (3-20 characters: letters, numbers, underscores, or periods) is required to register.'
      USING ERRCODE = '23514';
  END IF;

  raw_avatar := NULLIF(btrim(new.raw_user_meta_data->>'avatar_url'), '');

  IF raw_avatar IS NOT NULL
     AND length(raw_avatar) <= 512
     AND raw_avatar ~ '^https://(uuzicvhytitmnccyonno\.supabase\.co/storage/v1/object/public/avatars/|lh[3-6]\.googleusercontent\.com/)' THEN
    safe_avatar := raw_avatar;
  ELSE
    safe_avatar := NULL;
  END IF;

  INSERT INTO public.profiles (id, username, discriminator, avatar_url)
  VALUES (new.id, handle, '0000', safe_avatar);

  RETURN new;
END;
$function$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
