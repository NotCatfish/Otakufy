-- Award 1 XP per correct answer immediately in record_graded_item and update
-- daily streak once the user completes at least 5 questions in a UTC day.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS daily_questions_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS daily_questions_date date;

CREATE OR REPLACE FUNCTION public.record_graded_item(
  p_user_id uuid,
  p_session_id uuid,
  p_mode_key text,
  p_item_key text,
  p_action text,
  p_earned_xp integer,
  p_is_correct boolean,
  p_effective_cat text,
  p_is_srs_mode boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_session public.quiz_sessions%ROWTYPE;
  v_batch_meta jsonb;
  v_revealed jsonb;
  v_in_revealed boolean := false;
  v_tainted boolean := false;
  v_eff_xp integer := GREATEST(0, COALESCE(p_earned_xp, 0));
  v_eff_correct boolean := COALESCE(p_is_correct, false);
  v_base_item_id uuid;
  v_srs_id uuid;
  v_srs_xp_awarded boolean := false;
  v_receipt_key text;
  v_rcpt jsonb;
  v_graded jsonb;
  v_score integer;
  v_correct integer;
  v_cur_streak integer;
  v_max_streak integer;
  v_had_failure boolean;
  v_grade_label text;
  v_now_utc timestamp with time zone := timezone('UTC', now());
  v_today date := (timezone('UTC', now()))::date;
  v_prof_xp integer := 0;
  v_prof_streak integer := 0;
  v_prof_last_active timestamp with time zone;
  v_daily_count integer := 0;
  v_daily_date date;
  v_new_xp integer := 0;
  v_new_level integer := 1;
  v_new_streak integer := 0;
  v_new_last_active timestamp with time zone;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: service_role required';
  END IF;
  IF p_action NOT IN ('grade', 'reveal') THEN
    RAISE EXCEPTION 'Invalid grading action';
  END IF;

  SELECT * INTO v_session
  FROM public.quiz_sessions
  WHERE id = p_session_id
    AND user_id = p_user_id
    AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or inactive quiz session';
  END IF;

  IF v_session.category NOT IN ('all', 'random', 'srs')
     AND lower(COALESCE(p_effective_cat, '')) <> lower(v_session.category) THEN
    RAISE EXCEPTION 'Item category does not match active quiz session';
  END IF;

  IF NOT COALESCE(p_is_srs_mode, false) AND COALESCE(btrim(p_mode_key), '') <> '' THEN
    SELECT metadata INTO v_batch_meta
    FROM public.user_active_batches
    WHERE user_id = p_user_id
      AND mode_key = p_mode_key
    FOR UPDATE;

    IF FOUND THEN
      v_batch_meta := COALESCE(v_batch_meta, '{}'::jsonb);
      v_revealed := COALESCE(v_batch_meta->'revealed_ids', '[]'::jsonb);
      SELECT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(v_revealed) AS elem
        WHERE elem = p_item_key
      ) INTO v_in_revealed;

      IF v_in_revealed THEN
        v_tainted := true;
        v_eff_xp := 0;
        v_eff_correct := false;
      ELSIF p_action IN ('reveal', 'grade') THEN
        UPDATE public.user_active_batches
        SET metadata = jsonb_set(v_batch_meta, '{revealed_ids}', v_revealed || to_jsonb(p_item_key), true),
            updated_at = NOW()
        WHERE user_id = p_user_id AND mode_key = p_mode_key;
      END IF;
    END IF;
  END IF;

  IF COALESCE(p_is_srs_mode, false) AND p_action = 'grade' AND v_eff_xp > 0 THEN
    BEGIN
      v_base_item_id := split_part(p_item_key, '_', 1)::uuid;
    EXCEPTION WHEN OTHERS THEN
      v_base_item_id := NULL;
    END;

    IF v_base_item_id IS NOT NULL THEN
      SELECT id, xp_awarded INTO v_srs_id, v_srs_xp_awarded
      FROM public.srs_reviews
      WHERE user_id = p_user_id
        AND item_id = v_base_item_id
      FOR UPDATE;

      IF FOUND THEN
        IF COALESCE(v_srs_xp_awarded, false) THEN
          v_tainted := true;
          v_eff_xp := 0;
          v_eff_correct := false;
        ELSE
          UPDATE public.srs_reviews
          SET xp_awarded = true
          WHERE id = v_srs_id;
        END IF;
      END IF;
    END IF;
  END IF;

  IF p_action = 'reveal' THEN
    v_tainted := true;
    v_eff_xp := 0;
    v_eff_correct := false;
  END IF;

  v_receipt_key := 'quiz_receipt:' || p_session_id::text;
  INSERT INTO public.user_active_batches (user_id, mode_key, active_ids, seen_ids, batch_issued_at, metadata)
  VALUES (
    p_user_id,
    v_receipt_key,
    '[]'::jsonb,
    '[]'::jsonb,
    NOW(),
    jsonb_build_object('category', v_session.category, 'queue_length', v_session.queue_length)
  )
  ON CONFLICT (user_id, mode_key) DO NOTHING;

  SELECT COALESCE(metadata, '{}'::jsonb) INTO v_rcpt
  FROM public.user_active_batches
  WHERE user_id = p_user_id AND mode_key = v_receipt_key
  FOR UPDATE;

  v_graded := COALESCE(v_rcpt->'graded', '{}'::jsonb);
  IF v_graded ? p_item_key THEN
    RETURN jsonb_build_object(
      'already_graded', true,
      'xp_awarded', 0,
      'tainted', v_tainted,
      'had_failure', COALESCE((v_rcpt->>'had_failure')::boolean, false)
    );
  END IF;

  v_grade_label := CASE
    WHEN p_action = 'reveal' OR v_tainted THEN 'revealed'
    WHEN v_eff_correct THEN 'correct'
    ELSE 'incorrect'
  END;
  v_graded := jsonb_set(v_graded, ARRAY[p_item_key], to_jsonb(v_grade_label), true);

  v_score := COALESCE((v_rcpt->>'score')::integer, 0) + v_eff_xp;
  v_correct := COALESCE((v_rcpt->>'correct_count')::integer, 0) + CASE WHEN v_eff_correct THEN 1 ELSE 0 END;
  IF v_eff_correct THEN
    v_cur_streak := COALESCE((v_rcpt->>'current_streak')::integer, 0) + 1;
    v_max_streak := GREATEST(COALESCE((v_rcpt->>'max_streak')::integer, 0), v_cur_streak);
  ELSE
    v_cur_streak := 0;
    v_max_streak := COALESCE((v_rcpt->>'max_streak')::integer, 0);
  END IF;
  v_had_failure := COALESCE((v_rcpt->>'had_failure')::boolean, false)
    OR (p_action = 'reveal')
    OR v_tainted
    OR (NOT v_eff_correct);

  UPDATE public.user_active_batches
  SET metadata = v_rcpt || jsonb_build_object(
        'graded', v_graded,
        'score', v_score,
        'correct_count', v_correct,
        'current_streak', v_cur_streak,
        'max_streak', v_max_streak,
        'had_failure', v_had_failure,
        'category', v_session.category,
        'queue_length', v_session.queue_length
      ),
      updated_at = NOW()
  WHERE user_id = p_user_id AND mode_key = v_receipt_key;

  SELECT xp, streak, last_active, daily_questions_count, daily_questions_date
  INTO v_prof_xp, v_prof_streak, v_prof_last_active, v_daily_count, v_daily_date
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_daily_date = v_today THEN
      v_daily_count := COALESCE(v_daily_count, 0) + 1;
    ELSE
      v_daily_count := 1;
    END IF;

    v_new_xp := COALESCE(v_prof_xp, 0) + v_eff_xp;
    v_new_level := FLOOR(SQRT(v_new_xp / 500.0)) + 1;

    IF v_daily_count >= 5 THEN
      IF v_prof_last_active IS NULL THEN
        v_new_streak := 1;
      ELSIF (v_prof_last_active AT TIME ZONE 'UTC')::date = v_today THEN
        v_new_streak := GREATEST(COALESCE(v_prof_streak, 0), 1);
      ELSIF (v_prof_last_active AT TIME ZONE 'UTC')::date = (v_today - 1) THEN
        v_new_streak := COALESCE(v_prof_streak, 0) + 1;
      ELSE
        v_new_streak := 1;
      END IF;
      v_new_last_active := v_now_utc;
    ELSE
      IF v_prof_last_active IS NOT NULL AND (v_prof_last_active AT TIME ZONE 'UTC')::date < (v_today - 1) THEN
        v_new_streak := 0;
      ELSE
        v_new_streak := COALESCE(v_prof_streak, 0);
      END IF;
      v_new_last_active := v_prof_last_active;
    END IF;

    UPDATE public.profiles
    SET xp = v_new_xp,
        level = v_new_level,
        streak = v_new_streak,
        last_active = v_new_last_active,
        daily_questions_count = v_daily_count,
        daily_questions_date = v_today
    WHERE id = p_user_id;
  END IF;

  RETURN jsonb_build_object(
    'already_graded', false,
    'xp_awarded', v_eff_xp,
    'tainted', v_tainted,
    'had_failure', v_had_failure,
    'new_xp', v_new_xp,
    'new_level', v_new_level,
    'new_streak', v_new_streak,
    'daily_questions_count', v_daily_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_graded_item(uuid, uuid, text, text, text, integer, boolean, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_graded_item(uuid, uuid, text, text, text, integer, boolean, text, boolean) TO service_role;
