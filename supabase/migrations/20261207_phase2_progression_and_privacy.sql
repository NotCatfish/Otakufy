-- Phase 2 Security Remediation (Round 6): HIGH-01, HIGH-03, HIGH-04
-- 1. Lock user_item_progress & srs_reviews to SELECT-only for authenticated clients.
-- 2. Lock submit_review, complete_srs_review_item, award_quiz_xp, record_quest_progress to service_role.
-- 3. Lock check_email_in_use to service_role.
-- 4. Harden search_users (min 3 chars, ILIKE escaping, exclude private profiles) and get_profile_safely (hide private profiles).

-- 1. Progression & SRS table lockdown
REVOKE INSERT, UPDATE, DELETE ON public.user_item_progress, public.srs_reviews FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Users can insert own progress" ON public.user_item_progress;
DROP POLICY IF EXISTS "Users can update own progress" ON public.user_item_progress;
DROP POLICY IF EXISTS "Users can insert their own srs_reviews" ON public.srs_reviews;
DROP POLICY IF EXISTS "Users can update their own srs_reviews" ON public.srs_reviews;

-- 2. Service-role-only progression & SRS RPCs
DROP FUNCTION IF EXISTS public.submit_review(text, uuid, boolean);
CREATE OR REPLACE FUNCTION public.submit_review(
  p_category text,
  p_item_id uuid,
  p_is_correct boolean,
  p_user_id uuid DEFAULT NULL::uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_user_id UUID := COALESCE(p_user_id, auth.uid());
    v_srs_level INT;
    v_times_seen INT;
    v_times_correct INT;
    v_accuracy FLOAT;
    v_next_review TIMESTAMPTZ;
    v_is_mastered BOOLEAN;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required';
    END IF;
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Target user_id is required';
    END IF;

    SELECT srs_level, times_seen, times_correct
    INTO v_srs_level, v_times_seen, v_times_correct
    FROM public.user_item_progress
    WHERE user_id = v_user_id AND category = p_category AND item_id = p_item_id;

    IF NOT FOUND THEN
        v_srs_level := 0;
        v_times_seen := 0;
        v_times_correct := 0;
    END IF;

    v_times_seen := v_times_seen + 1;
    IF p_is_correct THEN
        v_times_correct := v_times_correct + 1;
        v_srs_level := LEAST(v_srs_level + 1, 9);
    ELSE
        v_srs_level := GREATEST(v_srs_level - 2, 0);
    END IF;

    v_accuracy := (v_times_correct::FLOAT / v_times_seen::FLOAT) * 100.0;
    v_is_mastered := v_accuracy >= 85.0 AND v_times_seen >= 3;

    v_next_review := NOW() + CASE v_srs_level
        WHEN 0 THEN interval '1 minute'
        WHEN 1 THEN interval '4 hours'
        WHEN 2 THEN interval '8 hours'
        WHEN 3 THEN interval '1 day'
        WHEN 4 THEN interval '2 days'
        WHEN 5 THEN interval '1 week'
        WHEN 6 THEN interval '2 weeks'
        WHEN 7 THEN interval '1 month'
        WHEN 8 THEN interval '2 months'
        ELSE interval '4 months'
    END;

    INSERT INTO public.user_item_progress
        (user_id, category, item_id, srs_level, next_review_date, times_seen, times_correct, accuracy, is_mastered)
    VALUES
        (v_user_id, p_category, p_item_id, v_srs_level, v_next_review, v_times_seen, v_times_correct, v_accuracy, v_is_mastered)
    ON CONFLICT (user_id, category, item_id) DO UPDATE SET
        srs_level = EXCLUDED.srs_level,
        next_review_date = EXCLUDED.next_review_date,
        times_seen = EXCLUDED.times_seen,
        times_correct = EXCLUDED.times_correct,
        accuracy = EXCLUDED.accuracy,
        is_mastered = EXCLUDED.is_mastered;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_review(text, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_review(text, uuid, boolean, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_srs_review_item(
  p_user_id uuid,
  p_item_id uuid,
  p_attempts integer,
  p_correct_attempts integer,
  p_points integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required';
    END IF;

    UPDATE public.srs_reviews
    SET is_completed = true,
        attempts_count = GREATEST(0, COALESCE(p_attempts, 1)),
        correct_attempts = GREATEST(0, COALESCE(p_correct_attempts, 0)),
        points_at_completion = GREATEST(0, COALESCE(p_points, 0))
    WHERE user_id = p_user_id AND item_id = p_item_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.complete_srs_review_item(uuid, uuid, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_srs_review_item(uuid, uuid, integer, integer, integer) TO service_role;

DROP FUNCTION IF EXISTS public.award_quiz_xp(uuid, integer);
CREATE OR REPLACE FUNCTION public.award_quiz_xp(
  p_session_id uuid,
  xp_to_add integer,
  p_user_id uuid DEFAULT NULL::uuid
)
RETURNS TABLE(new_xp integer, new_level integer, new_streak integer, xp_added integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  caller_id uuid := COALESCE(p_user_id, auth.uid());
  session_record public.quiz_sessions%ROWTYPE;
  v_xp integer;
  v_streak integer;
  v_last_active timestamptz;
  time_elapsed_seconds integer;
  max_theoretical_xp integer;
  now_tz timestamptz := NOW();
  calc_streak integer;
  calc_level integer;
  calc_xp_to_add integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: service_role required';
  END IF;
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Target user_id is required';
  END IF;

  SELECT * INTO session_record
  FROM public.quiz_sessions
  WHERE id = p_session_id AND user_id = caller_id AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or already completed quiz session.';
  END IF;

  SELECT xp, streak, last_active INTO v_xp, v_streak, v_last_active
  FROM public.profiles
  WHERE id = caller_id
  FOR UPDATE;

  IF v_last_active IS NOT NULL AND EXTRACT(EPOCH FROM (now_tz - v_last_active)) < 15 THEN
    RAISE EXCEPTION 'Please wait at least 15 seconds between claiming XP.';
  END IF;

  time_elapsed_seconds := GREATEST(0, EXTRACT(EPOCH FROM (now_tz - session_record.created_at))::integer);
  max_theoretical_xp := LEAST(session_record.max_cards * 20, time_elapsed_seconds * 10);

  calc_xp_to_add := LEAST(xp_to_add, max_theoretical_xp, 2000);
  calc_xp_to_add := GREATEST(calc_xp_to_add, 0);

  UPDATE public.quiz_sessions SET status = 'completed' WHERE id = p_session_id;

  IF v_last_active IS NULL THEN
    calc_streak := 1;
  ELSIF date_trunc('day', v_last_active) = date_trunc('day', now_tz) THEN
    calc_streak := v_streak;
  ELSIF date_trunc('day', v_last_active) = date_trunc('day', now_tz - interval '1 day') THEN
    calc_streak := v_streak + 1;
  ELSE
    calc_streak := 1;
  END IF;

  v_xp := COALESCE(v_xp, 0) + calc_xp_to_add;
  calc_level := FLOOR(SQRT(v_xp / 500.0)) + 1;

  UPDATE public.profiles
  SET xp = v_xp, level = calc_level, streak = calc_streak, last_active = now_tz
  WHERE id = caller_id;

  RETURN QUERY SELECT v_xp, calc_level, calc_streak, calc_xp_to_add;
END;
$function$;

REVOKE ALL ON FUNCTION public.award_quiz_xp(uuid, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_quiz_xp(uuid, integer, uuid) TO service_role;

DROP FUNCTION IF EXISTS public.record_quest_progress(date, text, integer, integer, integer, uuid);
CREATE OR REPLACE FUNCTION public.record_quest_progress(
  p_assigned_date date,
  p_category text,
  p_correct_count integer,
  p_max_streak integer,
  p_queue_length integer,
  p_session_id uuid,
  p_user_id uuid DEFAULT NULL::uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := COALESCE(p_user_id, auth.uid());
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
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: service_role required';
  END IF;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Target user_id is required';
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
$function$;

REVOKE ALL ON FUNCTION public.record_quest_progress(date, text, integer, integer, integer, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_quest_progress(date, text, integer, integer, integer, uuid, uuid) TO service_role;

-- 3. Lock check_email_in_use to service_role
REVOKE ALL ON FUNCTION public.check_email_in_use(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_email_in_use(text, uuid) TO service_role;

-- 4. Profile Privacy & Directory Scraping Fix (HIGH-04)
CREATE OR REPLACE FUNCTION public.search_users(search_query text, current_user_id uuid)
RETURNS TABLE(id uuid, username text, avatar_url text, discriminator text, friendship_status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_auth_id uuid := auth.uid();
  cleaned text;
  escaped text;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_auth_id IS NULL THEN
      RAISE EXCEPTION 'Not authenticated';
    END IF;
    current_user_id := v_auth_id;
  ELSE
    current_user_id := coalesce(current_user_id, v_auth_id);
  END IF;

  cleaned := btrim(coalesce(search_query, ''));
  IF length(cleaned) < 3 THEN
    RETURN;
  END IF;

  escaped := replace(replace(replace(cleaned, '\', '\\'), '%', '\%'), '_', '\_');

  RETURN QUERY
  SELECT p.id, p.username, p.avatar_url, p.discriminator, f.status AS friendship_status
  FROM public.profiles p
  LEFT JOIN public.friendships f ON (
    (f.requester_id = current_user_id AND f.addressee_id = p.id)
    OR (f.requester_id = p.id AND f.addressee_id = current_user_id)
  )
  WHERE p.id <> current_user_id
    AND COALESCE(p.privacy_setting, 'public') <> 'private'
    AND p.username ILIKE '%' || escaped || '%' ESCAPE '\'
  ORDER BY
    CASE WHEN lower(p.username) = lower(cleaned) THEN 0 ELSE 1 END,
    CASE WHEN lower(p.username) LIKE lower(escaped) || '%' ESCAPE '\' THEN 0 ELSE 1 END,
    p.username
  LIMIT 20;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_profile_safely(target_user_id uuid)
RETURNS TABLE(id uuid, username text, avatar_url text, level integer, xp integer, streak integer, last_active timestamp with time zone, discriminator text, privacy_setting text)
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
         p.last_active, p.discriminator, p.privacy_setting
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
