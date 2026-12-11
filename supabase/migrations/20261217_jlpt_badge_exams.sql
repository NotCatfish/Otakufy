-- JLPT Badge Exams, Verified JLPT Rank & Anti-Tamper Progression Locks

-- 1. Add verified jlpt_rank to profiles (NULL = Unranked)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS jlpt_rank TEXT DEFAULT NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_jlpt_rank_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_jlpt_rank_check
  CHECK (jlpt_rank IS NULL OR jlpt_rank IN ('N5', 'N4', 'N3', 'N2', 'N1'));

-- 2. Lock jlpt_rank against direct client-side mutation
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
       OR NEW.last_active IS DISTINCT FROM OLD.last_active
       OR NEW.jlpt_rank IS DISTINCT FROM OLD.jlpt_rank THEN
      RAISE EXCEPTION 'Direct mutation of progression columns is forbidden';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 3. Update get_profile_safely to include jlpt_rank
DROP FUNCTION IF EXISTS public.get_profile_safely(uuid);
CREATE OR REPLACE FUNCTION public.get_profile_safely(target_user_id uuid)
RETURNS TABLE(
  id uuid,
  username text,
  avatar_url text,
  level integer,
  xp integer,
  streak integer,
  last_active timestamp with time zone,
  discriminator text,
  privacy_setting text,
  jlpt_rank text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  is_friend boolean;
  caller_id uuid := auth.uid();
BEGIN
  IF caller_id IS NULL AND coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.friendships
    WHERE status = 'accepted'
      AND (
        (requester_id = caller_id AND addressee_id = target_user_id)
        OR (requester_id = target_user_id AND addressee_id = caller_id)
      )
  ) INTO is_friend;

  RETURN QUERY
  SELECT p.id, p.username, p.avatar_url, p.level,
         p.xp,
         p.streak,
         p.last_active, p.discriminator, p.privacy_setting, p.jlpt_rank
  FROM public.profiles p
  WHERE p.id = target_user_id
    AND (
      p.id = caller_id
      OR COALESCE(auth.role(), '') = 'service_role'
      OR p.privacy_setting = 'public'
      OR (p.privacy_setting = 'friends_only' AND is_friend)
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_profile_safely(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_safely(uuid) TO authenticated, service_role;

-- 4. Per-user, per-level Badge Exam streak & cooldown state
CREATE TABLE IF NOT EXISTS public.user_jlpt_progress (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  jlpt_level TEXT NOT NULL CHECK (jlpt_level IN ('N5', 'N4', 'N3', 'N2', 'N1')),
  consecutive_passes INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_passes >= 0),
  badge_earned BOOLEAN NOT NULL DEFAULT FALSE,
  best_score INTEGER DEFAULT NULL,
  cooldown_until TIMESTAMPTZ DEFAULT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, jlpt_level)
);

ALTER TABLE public.user_jlpt_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own jlpt progress" ON public.user_jlpt_progress;
CREATE POLICY "Users can view own jlpt progress"
  ON public.user_jlpt_progress
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON public.user_jlpt_progress FROM PUBLIC, anon;
GRANT SELECT ON public.user_jlpt_progress TO authenticated;
GRANT ALL ON public.user_jlpt_progress TO service_role;

-- 5. Badge Exam attempts & active server-side session drafts
CREATE TABLE IF NOT EXISTS public.user_jlpt_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  jlpt_level TEXT NOT NULL CHECK (jlpt_level IN ('N5', 'N4', 'N3', 'N2', 'N1')),
  exam_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'passed', 'failed', 'expired')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  part1_deadline TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  current_stage TEXT NOT NULL DEFAULT 'part1' CHECK (current_stage IN ('part1', 'break', 'part2', 'finished')),
  exam_payload_stripped JSONB DEFAULT NULL,
  answer_key JSONB DEFAULT NULL,
  draft_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  answered_ratio DOUBLE PRECISION DEFAULT NULL,
  total_score INTEGER DEFAULT NULL,
  section_scores JSONB DEFAULT NULL,
  passed BOOLEAN DEFAULT NULL,
  completed_at TIMESTAMPTZ DEFAULT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_badge_exam_per_user
  ON public.user_jlpt_attempts (user_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_user_jlpt_attempts_user_level
  ON public.user_jlpt_attempts (user_id, jlpt_level, started_at DESC);

ALTER TABLE public.user_jlpt_attempts ENABLE ROW LEVEL SECURITY;

-- Strict lockdown: answer_key must never be readable by client; all reads/writes go via FastAPI service_role
REVOKE ALL ON public.user_jlpt_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.user_jlpt_attempts TO service_role;
