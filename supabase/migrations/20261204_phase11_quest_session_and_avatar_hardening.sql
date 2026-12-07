-- Phase 11 [HIGH-01, MED-04, LOW-01, LOW-04]:
-- 1. Bind record_quest_progress 1:1 to a completed, unrecorded quiz_sessions row.
-- 2. Enforce [CURRENT_DATE - 1, CURRENT_DATE + 1] timezone-safe date window on assign/progress/claim.
-- 3. Unify claim_quest_reward level formula with award_quiz_xp: FLOOR(SQRT(xp / 500.0)) + 1.
-- 4. Revoke PUBLIC execute on progression RPCs.
-- 5. Add DB CHECK allowlist on profiles.avatar_url and MIME/size limits on otakufy-data bucket.

-- ============================================================================
-- 1. Track 1:1 quest recording per completed quiz session
-- ============================================================================

ALTER TABLE public.quiz_sessions
  ADD COLUMN IF NOT EXISTS quest_recorded boolean NOT NULL DEFAULT false;

-- ============================================================================
-- 2. Tighten assign_daily_quests date bounds
-- ============================================================================

CREATE OR REPLACE FUNCTION public.assign_daily_quests(p_assigned_date date DEFAULT CURRENT_DATE)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_date date := COALESCE(p_assigned_date, CURRENT_DATE);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF v_date < (CURRENT_DATE - 1) OR v_date > (CURRENT_DATE + 1) THEN
    RAISE EXCEPTION 'Quest date out of allowed range.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text || ':' || v_date::text));

  IF EXISTS (
    SELECT 1 FROM public.user_active_quests
    WHERE user_id = v_user_id AND assigned_date = v_date
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.user_active_quests (user_id, quest_id, assigned_date, current_progress, is_completed, is_claimed)
  SELECT v_user_id, selected.id, v_date, 0, false, false
  FROM (
    (SELECT id FROM public.daily_quests_pool WHERE difficulty = 'easy' ORDER BY random() LIMIT 2)
    UNION ALL
    (SELECT id FROM public.daily_quests_pool WHERE difficulty = 'medium' ORDER BY random() LIMIT 1)
    UNION ALL
    (SELECT id FROM public.daily_quests_pool WHERE difficulty = 'hard' ORDER BY random() LIMIT 1)
  ) AS selected;
END;
$$;

-- ============================================================================
-- 3. Bind record_quest_progress to verified completed quiz_sessions
-- ============================================================================

DROP FUNCTION IF EXISTS public.record_quest_progress(date, text, integer, integer, integer);

CREATE OR REPLACE FUNCTION public.record_quest_progress(
  p_assigned_date date,
  p_category text,
  p_correct_count integer,
  p_max_streak integer,
  p_queue_length integer,
  p_session_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_date date := COALESCE(p_assigned_date, CURRENT_DATE);
  v_session record;
  v_max_cards integer;
  v_correct integer;
  v_streak integer;
  v_qlen integer;
  v_cat_type text;
  q_rec record;
  v_new_progress integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_session_id IS NULL THEN
    RAISE EXCEPTION 'Quiz session ID is required to record quest progress.';
  END IF;

  IF v_date < (CURRENT_DATE - 1) OR v_date > (CURRENT_DATE + 1) THEN
    RAISE EXCEPTION 'Quest date out of allowed range.';
  END IF;

  SELECT id, max_cards INTO v_session
  FROM public.quiz_sessions
  WHERE id = p_session_id
    AND user_id = v_user_id
    AND status = 'completed'
    AND quest_recorded = false
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid, incomplete, or already recorded quiz session.';
  END IF;

  UPDATE public.quiz_sessions
  SET quest_recorded = true
  WHERE id = p_session_id;

  v_max_cards := LEAST(GREATEST(COALESCE(v_session.max_cards, 100), 1), 100);
  v_correct := LEAST(GREATEST(COALESCE(p_correct_count, 0), 0), v_max_cards);
  v_streak := LEAST(GREATEST(COALESCE(p_max_streak, 0), 0), v_max_cards);
  v_qlen := LEAST(GREATEST(COALESCE(p_queue_length, 1), 1), v_max_cards);

  v_cat_type := CASE lower(COALESCE(p_category, ''))
    WHEN 'kanji' THEN 'kanji_count'
    WHEN 'vocabulary' THEN 'vocab_count'
    WHEN 'grammar' THEN 'grammar_count'
    WHEN 'listening' THEN 'listening_count'
    ELSE NULL
  END;

  FOR q_rec IN
    SELECT q.id, q.current_progress, p.quest_type, p.target_amount
    FROM public.user_active_quests q
    JOIN public.daily_quests_pool p ON p.id = q.quest_id
    WHERE q.user_id = v_user_id
      AND q.assigned_date = v_date
      AND q.is_claimed = false
    FOR UPDATE OF q
  LOOP
    v_new_progress := q_rec.current_progress;

    IF q_rec.quest_type = 'streak_count' THEN
      IF v_streak > q_rec.current_progress THEN
        v_new_progress := v_streak;
      END IF;
    ELSIF q_rec.quest_type = 'session_count' THEN
      v_new_progress := q_rec.current_progress + 1;
    ELSIF q_rec.quest_type = 'total_count' THEN
      v_new_progress := q_rec.current_progress + v_correct;
    ELSIF v_cat_type IS NOT NULL AND q_rec.quest_type = v_cat_type THEN
      v_new_progress := q_rec.current_progress + v_correct;
    ELSIF q_rec.quest_type = 'perfect_session' AND v_correct >= v_qlen THEN
      v_new_progress := q_rec.current_progress + 1;
    END IF;

    IF v_new_progress <> q_rec.current_progress THEN
      UPDATE public.user_active_quests
      SET current_progress = v_new_progress,
          is_completed = (v_new_progress >= q_rec.target_amount)
      WHERE id = q_rec.id;
    END IF;
  END LOOP;
END;
$$;

-- ============================================================================
-- 4. Bound claim_quest_reward date window & unify quadratic level formula
-- ============================================================================

CREATE OR REPLACE FUNCTION public.claim_quest_reward(p_active_quest_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_xp_reward integer;
  v_quest_id integer;
  v_current_xp integer;
  v_current_level integer;
  v_new_xp integer;
  v_new_level integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT q.quest_id, p.xp_reward
  INTO v_quest_id, v_xp_reward
  FROM public.user_active_quests q
  JOIN public.daily_quests_pool p ON p.id = q.quest_id
  WHERE q.id = p_active_quest_id
    AND q.user_id = v_user_id
    AND q.is_claimed = false
    AND q.current_progress >= p.target_amount
    AND q.assigned_date BETWEEN (CURRENT_DATE - 1) AND (CURRENT_DATE + 1)
  FOR UPDATE OF q;

  IF v_quest_id IS NULL OR v_xp_reward IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Quest invalid, expired, incomplete, or already claimed.');
  END IF;

  UPDATE public.user_active_quests
  SET is_claimed = true, is_completed = true
  WHERE id = p_active_quest_id;

  SELECT xp, level INTO v_current_xp, v_current_level FROM public.profiles WHERE id = v_user_id FOR UPDATE;
  v_new_xp := COALESCE(v_current_xp, 0) + v_xp_reward;
  v_new_level := GREATEST(COALESCE(v_current_level, 1), FLOOR(SQRT(v_new_xp / 500.0))::integer + 1);

  UPDATE public.profiles
  SET xp = v_new_xp,
      level = v_new_level
  WHERE id = v_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'xp_awarded', v_xp_reward,
    'new_xp', v_new_xp,
    'new_level', v_new_level
  );
END;
$$;

-- ============================================================================
-- 5. Revoke PUBLIC and anon execute on all progression RPCs [LOW-01]
-- ============================================================================

REVOKE ALL ON FUNCTION public.start_quiz_session(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_quiz_session(integer) TO authenticated;

REVOKE ALL ON FUNCTION public.award_quiz_xp(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_quiz_xp(uuid, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.claim_quest_reward(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_quest_reward(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.assign_daily_quests(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_daily_quests(date) TO authenticated;

REVOKE ALL ON FUNCTION public.record_quest_progress(date, text, integer, integer, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_quest_progress(date, text, integer, integer, integer, uuid) TO authenticated;

-- ============================================================================
-- 6. Allowlist profiles.avatar_url [MED-04] & tighten otakufy-data bucket [LOW-04]
-- ============================================================================

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_avatar_url_allowlist_chk;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_avatar_url_allowlist_chk
  CHECK (
    avatar_url IS NULL
    OR (
      length(avatar_url) <= 512
      AND avatar_url ~ '^https://(uuzicvhytitmnccyonno\.supabase\.co/storage/v1/object/public/avatars/|lh3\.googleusercontent\.com/)'
    )
  );

UPDATE storage.buckets
SET file_size_limit = 10485760,
    allowed_mime_types = ARRAY['application/json']
WHERE id = 'otakufy-data';
