-- Phase 2 [HIGH-01, HIGH-02, MED-07, LOW-02]:
-- Lock friendships RLS, profiles column updates, progression tamper guards, storage buckets, and SECURITY DEFINER search_path.

-- 1. [HIGH-01] friendships: only addressee may accept a pending request; participants immutable
DROP POLICY IF EXISTS "Users can update their friendships" ON public.friendships;

CREATE POLICY "Addressee can accept pending friendships"
  ON public.friendships
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = addressee_id AND status = 'pending')
  WITH CHECK (auth.uid() = addressee_id AND status = 'accepted');

CREATE OR REPLACE FUNCTION public.prevent_friendship_participant_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.requester_id IS DISTINCT FROM OLD.requester_id
     OR NEW.addressee_id IS DISTINCT FROM OLD.addressee_id THEN
    RAISE EXCEPTION 'Cannot mutate friendship participant IDs';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_friendship_participant_change ON public.friendships;
CREATE TRIGGER trg_prevent_friendship_participant_change
  BEFORE UPDATE ON public.friendships
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_friendship_participant_change();

-- 2. [HIGH-02] profiles: restrict authenticated UPDATE to safe profile columns + progression trigger
REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (username, avatar_url, privacy_setting) ON public.profiles TO authenticated;

CREATE OR REPLACE FUNCTION public.protect_profile_progression_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND COALESCE(current_setting('role', true), '') <> 'service_role' THEN
    IF NEW.xp IS DISTINCT FROM OLD.xp
       OR NEW.level IS DISTINCT FROM OLD.level
       OR NEW.streak IS DISTINCT FROM OLD.streak
       OR NEW.discriminator IS DISTINCT FROM OLD.discriminator
       OR NEW.last_active IS DISTINCT FROM OLD.last_active THEN
      RAISE EXCEPTION 'Direct mutation of progression columns is forbidden';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_progression_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_progression_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_progression_columns();

-- 3. [HIGH-02] user_active_quests: block direct client tampering with is_claimed / ownership
CREATE OR REPLACE FUNCTION public.protect_quest_claim_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND COALESCE(current_setting('role', true), '') <> 'service_role' THEN
    IF NEW.is_claimed IS DISTINCT FROM OLD.is_claimed
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.quest_id IS DISTINCT FROM OLD.quest_id
       OR NEW.assigned_date IS DISTINCT FROM OLD.assigned_date THEN
      RAISE EXCEPTION 'Direct mutation of quest claim or assignment metadata is forbidden';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_quest_claim_integrity ON public.user_active_quests;
CREATE TRIGGER trg_protect_quest_claim_integrity
  BEFORE UPDATE ON public.user_active_quests
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_quest_claim_integrity();

-- 4. [MED-07] Storage buckets: privatize listening-audio and folder-scope avatars + DELETE policy
UPDATE storage.buckets
SET public = false,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY['audio/mpeg']
WHERE id = 'listening-audio';

DROP POLICY IF EXISTS "Users can only upload their own avatars." ON storage.objects;
CREATE POLICY "Users can only upload their own avatars."
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users can delete their own avatars." ON storage.objects;
CREATE POLICY "Users can delete their own avatars."
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND auth.uid() = owner
  );

-- 5. [LOW-02] Pin search_path on SECURITY DEFINER handle_new_user()
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  random_disc text;
  handle text;
  adjectives text[] := array['Crimson', 'Neon', 'Shadow', 'Silent', 'Cosmic', 'Lunar', 'Solar', 'Astral', 'Midnight', 'Zen', 'Cyber', 'Crystal', 'Phantom', 'Hidden', 'Azure', 'Golden', 'Silver'];
  nouns text[] := array['Ronin', 'Samurai', 'Ninja', 'Kitsune', 'Dragon', 'Tiger', 'Kami', 'Oni', 'Tengu', 'Yokai', 'Otaku', 'Sensei', 'Senpai', 'Bushi', 'Kage', 'Neko'];
BEGIN
  random_disc := lpad(floor(random() * 10000)::text, 4, '0');
  handle := adjectives[1 + (floor(random() * array_length(adjectives, 1))::int)] || nouns[1 + (floor(random() * array_length(nouns, 1))::int)];
  INSERT INTO public.profiles (id, username, discriminator, avatar_url)
  VALUES (new.id, handle, random_disc, new.raw_user_meta_data->>'avatar_url');
  RETURN new;
END;
$$;
