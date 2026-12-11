-- Badge Passer Ranks (#X / N), Daily Rank Recalculation & Per-User Study Stats

-- 1. Extend user_jlpt_progress with badge_earned_at & badge_serial
ALTER TABLE public.user_jlpt_progress
  ADD COLUMN IF NOT EXISTS badge_earned_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS badge_serial INTEGER DEFAULT NULL;

-- 2. Materialized daily-reconciled total earners per JLPT level
CREATE TABLE IF NOT EXISTS public.jlpt_badge_totals (
  jlpt_level TEXT PRIMARY KEY CHECK (jlpt_level IN ('N5', 'N4', 'N3', 'N2', 'N1')),
  total_earners INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.jlpt_badge_totals (jlpt_level, total_earners)
VALUES ('N5', 0), ('N4', 0), ('N3', 0), ('N2', 0), ('N1', 0)
ON CONFLICT (jlpt_level) DO NOTHING;

ALTER TABLE public.jlpt_badge_totals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read badge totals" ON public.jlpt_badge_totals;
CREATE POLICY "Public can read badge totals"
  ON public.jlpt_badge_totals
  FOR SELECT
  TO anon, authenticated
  USING (true);

REVOKE ALL ON public.jlpt_badge_totals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.jlpt_badge_totals TO anon, authenticated;
GRANT ALL ON public.jlpt_badge_totals TO service_role;

-- 3. Daily recalculation RPC (run once per day via cron to compact deleted accounts' ranks & totals)
CREATE OR REPLACE FUNCTION public.recalculate_badge_ranks()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Remove any orphaned progress rows whose auth user no longer exists
  DELETE FROM public.user_jlpt_progress p
  WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.user_id);

  -- Re-rank badge_serial sequentially per level based on badge_earned_at
  WITH ranked AS (
    SELECT user_id, jlpt_level,
           ROW_NUMBER() OVER (PARTITION BY jlpt_level ORDER BY COALESCE(badge_earned_at, updated_at) ASC, user_id ASC) AS new_serial
    FROM public.user_jlpt_progress
    WHERE badge_earned = TRUE
  )
  UPDATE public.user_jlpt_progress p
  SET badge_serial = r.new_serial
  FROM ranked r
  WHERE p.user_id = r.user_id AND p.jlpt_level = r.jlpt_level;

  -- Update per-level active total earners
  UPDATE public.jlpt_badge_totals t
  SET total_earners = COALESCE((
    SELECT COUNT(*)::integer
    FROM public.user_jlpt_progress p
    WHERE p.jlpt_level = t.jlpt_level AND p.badge_earned = TRUE
  ), 0),
  updated_at = NOW();
END;
$$;

REVOKE ALL ON FUNCTION public.recalculate_badge_ranks() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_badge_ranks() TO service_role;

-- 4. Public Badge Holders Leaderboard RPC (public profiles only, 1st -> last per level)
CREATE OR REPLACE FUNCTION public.get_badge_leaderboard(target_level text)
RETURNS TABLE(
  id uuid,
  username text,
  avatar_url text,
  level integer,
  xp integer,
  jlpt_rank text,
  badge_serial integer,
  badge_earned_at timestamp with time zone,
  total_earners integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total integer := 0;
BEGIN
  IF target_level NOT IN ('N5', 'N4', 'N3', 'N2', 'N1') THEN
    RAISE EXCEPTION 'Invalid JLPT level';
  END IF;

  SELECT COALESCE(t.total_earners, 0) INTO v_total
  FROM public.jlpt_badge_totals t
  WHERE t.jlpt_level = target_level;

  RETURN QUERY
  SELECT p.id, p.username, p.avatar_url, p.level, p.xp, p.jlpt_rank,
         prog.badge_serial, prog.badge_earned_at, v_total
  FROM public.user_jlpt_progress prog
  JOIN public.profiles p ON p.id = prog.user_id
  WHERE prog.jlpt_level = target_level
    AND prog.badge_earned = TRUE
    AND p.privacy_setting = 'public'
  ORDER BY prog.badge_serial ASC NULLS LAST, prog.badge_earned_at ASC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.get_badge_leaderboard(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_badge_leaderboard(text) TO anon, authenticated, service_role;

-- 5. Per-user normalized Study Stats table (owner-only detailed breakdown; public overall accuracy only)
CREATE TABLE IF NOT EXISTS public.user_study_stats (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('kana', 'kanji', 'vocabulary', 'grammar', 'comprehension', 'listening')),
  jlpt_level TEXT NOT NULL CHECK (jlpt_level IN ('Hiragana', 'Katakana', 'N5', 'N4', 'N3', 'N2', 'N1')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  correct INTEGER NOT NULL DEFAULT 0 CHECK (correct >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, category, jlpt_level)
);

ALTER TABLE public.user_study_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own study stats" ON public.user_study_stats;
CREATE POLICY "Users can view own study stats"
  ON public.user_study_stats
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON public.user_study_stats FROM PUBLIC, anon;
GRANT SELECT ON public.user_study_stats TO authenticated;
GRANT ALL ON public.user_study_stats TO service_role;

-- 6. Atomic batch increment RPC for user_study_stats (service_role only)
CREATE OR REPLACE FUNCTION public.increment_study_stats(
  p_user_id uuid,
  p_category text,
  p_level text,
  p_attempts integer,
  p_correct integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_attempts <= 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.user_study_stats (user_id, category, jlpt_level, attempts, correct, updated_at)
  VALUES (p_user_id, p_category, p_level, p_attempts, GREATEST(0, LEAST(p_correct, p_attempts)), NOW())
  ON CONFLICT (user_id, category, jlpt_level)
  DO UPDATE SET
    attempts = public.user_study_stats.attempts + EXCLUDED.attempts,
    correct = public.user_study_stats.correct + EXCLUDED.correct,
    updated_at = NOW();
END;
$$;

REVOKE ALL ON FUNCTION public.increment_study_stats(uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_study_stats(uuid, text, text, integer, integer) TO service_role;

-- 7. Update get_profile_safely to include overall_accuracy (aggregate % only, never per-category breakdown)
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
  jlpt_rank text,
  overall_accuracy numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  is_friend boolean;
  caller_id uuid := auth.uid();
  v_accuracy numeric := NULL;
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

  SELECT CASE
    WHEN COALESCE(SUM(s.attempts), 0) > 0
      THEN ROUND((SUM(s.correct)::numeric * 100.0) / SUM(s.attempts)::numeric, 1)
    ELSE NULL
  END INTO v_accuracy
  FROM public.user_study_stats s
  WHERE s.user_id = target_user_id;

  RETURN QUERY
  SELECT p.id, p.username, p.avatar_url, p.level,
         p.xp,
         p.streak,
         p.last_active, p.discriminator, p.privacy_setting, p.jlpt_rank,
         v_accuracy AS overall_accuracy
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
