-- Round 7 Security Remediation — Phase 1: Atomic Progression, Anti-Cheat Receipts & Corpus Ownership
-- Covers: HIGH-01, HIGH-03, Silent Bugs #2 & #3, Gaps #1.1-1.3, Traps #2.1-2.2, Final Catches #1-4

-- 1. Extend quiz_sessions & replace 1-arg start_quiz_session overload cleanly
ALTER TABLE public.quiz_sessions
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'random';

ALTER TABLE public.quiz_sessions
  ADD COLUMN IF NOT EXISTS queue_length integer NOT NULL DEFAULT 10;

DROP FUNCTION IF EXISTS public.start_quiz_session(integer);
DROP FUNCTION IF EXISTS public.start_quiz_session(integer, text);

CREATE OR REPLACE FUNCTION public.start_quiz_session(
  p_card_amount integer,
  p_category text DEFAULT 'random'::text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_cards integer;
  v_cat text;
  v_recent_count integer;
  new_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_cards := LEAST(GREATEST(COALESCE(p_card_amount, 10), 1), 100);
  v_cat := lower(btrim(COALESCE(p_category, 'random')));
  IF v_cat NOT IN ('kanji', 'vocabulary', 'grammar', 'comprehension', 'listening', 'all', 'random', 'srs') THEN
    v_cat := 'random';
  END IF;

  UPDATE public.quiz_sessions
  SET status = 'expired'
  WHERE user_id = v_user_id
    AND status = 'active'
    AND created_at < NOW() - INTERVAL '2 hours';

  SELECT COUNT(*) INTO v_recent_count
  FROM public.quiz_sessions
  WHERE user_id = v_user_id
    AND created_at > NOW() - INTERVAL '60 seconds';

  IF v_recent_count >= 5 THEN
    RAISE EXCEPTION 'Too many quiz sessions started. Please wait before starting another.';
  END IF;

  INSERT INTO public.quiz_sessions (user_id, max_cards, category, queue_length)
  VALUES (v_user_id, v_cards, v_cat, v_cards)
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.start_quiz_session(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_quiz_session(integer, text) TO authenticated, service_role;

-- 2. Server-side SRS attempt/point tracking & reveal tainting
ALTER TABLE public.srs_reviews
  ADD COLUMN IF NOT EXISTS points integer NOT NULL DEFAULT 0;

ALTER TABLE public.srs_reviews
  ADD COLUMN IF NOT EXISTS points_at_completion integer NOT NULL DEFAULT 0;

ALTER TABLE public.srs_reviews
  ADD COLUMN IF NOT EXISTS last_revealed_at timestamp with time zone;

CREATE OR REPLACE FUNCTION public.record_srs_attempt(
  p_user_id uuid,
  p_item_id uuid,
  p_is_correct boolean,
  p_is_reveal boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.srs_reviews%ROWTYPE;
  v_attempts integer;
  v_correct integer;
  v_points integer;
  v_recent_reveal boolean := false;
  v_passed boolean := false;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: service_role required';
  END IF;

  SELECT * INTO v_row
  FROM public.srs_reviews
  WHERE user_id = p_user_id
    AND item_id = p_item_id
    AND is_completed = false
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false, 'passed_srs', false, 'tainted', false);
  END IF;

  IF p_is_reveal THEN
    UPDATE public.srs_reviews
    SET points = 0,
        last_revealed_at = NOW(),
        attempts_count = COALESCE(attempts_count, 0) + 1
    WHERE id = v_row.id;

    RETURN jsonb_build_object('found', true, 'passed_srs', false, 'tainted', true);
  END IF;

  v_attempts := COALESCE(v_row.attempts_count, 0) + 1;
  v_correct := COALESCE(v_row.correct_attempts, 0) + CASE WHEN p_is_correct THEN 1 ELSE 0 END;
  v_points := CASE WHEN p_is_correct THEN COALESCE(v_row.points, 0) + 1 ELSE GREATEST(0, COALESCE(v_row.points, 0) - 1) END;
  v_recent_reveal := (v_row.last_revealed_at IS NOT NULL AND v_row.last_revealed_at > NOW() - INTERVAL '10 minutes');
  v_passed := (NOT v_recent_reveal) AND ((v_attempts = 1 AND p_is_correct) OR v_points >= 4);

  UPDATE public.srs_reviews
  SET attempts_count = v_attempts,
      correct_attempts = v_correct,
      points = v_points,
      is_completed = v_passed,
      points_at_completion = CASE WHEN v_passed THEN v_points ELSE points_at_completion END
  WHERE id = v_row.id;

  RETURN jsonb_build_object('found', true, 'passed_srs', v_passed, 'tainted', v_recent_reveal);
END;
$function$;

REVOKE ALL ON FUNCTION public.record_srs_attempt(uuid, uuid, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_srs_attempt(uuid, uuid, boolean, boolean) TO service_role;

-- 3. Next-review cooldown guard inside submit_review (blocks rapid repeat-grade SRS burn)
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
    v_next_review TIMESTAMPTZ;
    v_accuracy FLOAT;
    v_is_mastered BOOLEAN;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Forbidden: service_role required';
    END IF;
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Target user_id is required';
    END IF;

    SELECT srs_level, times_seen, times_correct, next_review_date
    INTO v_srs_level, v_times_seen, v_times_correct, v_next_review
    FROM public.user_item_progress
    WHERE user_id = v_user_id AND category = p_category AND item_id = p_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        v_srs_level := 0;
        v_times_seen := 0;
        v_times_correct := 0;
    ELSIF p_is_correct AND v_next_review IS NOT NULL AND v_next_review > NOW() THEN
        -- Prevent rapid repeat-grade farming before item is actually due again
        RETURN;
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

-- 4. Atomic record_graded_item RPC (FOR UPDATE receipt + cross-session revealed_ids taint)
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
  v_receipt_key text;
  v_rcpt jsonb;
  v_graded jsonb;
  v_score integer;
  v_correct integer;
  v_cur_streak integer;
  v_max_streak integer;
  v_had_failure boolean;
  v_grade_label text;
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

      IF p_action = 'reveal' THEN
        IF NOT v_in_revealed THEN
          UPDATE public.user_active_batches
          SET metadata = jsonb_set(v_batch_meta, '{revealed_ids}', v_revealed || to_jsonb(p_item_key), true),
              updated_at = NOW()
          WHERE user_id = p_user_id AND mode_key = p_mode_key;
        END IF;
      ELSIF v_in_revealed THEN
        v_tainted := true;
        v_eff_xp := 0;
        v_eff_correct := false;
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

  RETURN jsonb_build_object(
    'already_graded', false,
    'xp_awarded', v_eff_xp,
    'tainted', v_tainted,
    'had_failure', v_had_failure
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_graded_item(uuid, uuid, text, text, text, integer, boolean, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_graded_item(uuid, uuid, text, text, text, integer, boolean, text, boolean) TO service_role;

-- 5. Server-verified record_quest_progress reading category & queue_length from quiz_sessions
DROP FUNCTION IF EXISTS public.record_quest_progress(date, text, integer, integer, integer, uuid, uuid);

CREATE OR REPLACE FUNCTION public.record_quest_progress(
  p_assigned_date date,
  p_category text,
  p_correct_count integer,
  p_max_streak integer,
  p_queue_length integer,
  p_session_id uuid,
  p_user_id uuid DEFAULT NULL::uuid,
  p_had_failure boolean DEFAULT false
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

  SELECT id, max_cards, category, queue_length INTO v_session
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
  v_qlen := LEAST(GREATEST(COALESCE(v_session.queue_length, v_max_cards, 1), 1), v_max_cards);
  v_correct := LEAST(GREATEST(COALESCE(p_correct_count, 0), 0), v_qlen);
  v_streak := LEAST(GREATEST(COALESCE(p_max_streak, 0), 0), v_qlen);

  v_cat_type := CASE lower(COALESCE(v_session.category, ''))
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
    ELSIF q_rec.quest_type = 'perfect_session' AND NOT COALESCE(p_had_failure, false) AND v_qlen >= 5 AND v_correct >= v_qlen THEN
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

REVOKE ALL ON FUNCTION public.record_quest_progress(date, text, integer, integer, integer, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_quest_progress(date, text, integer, integer, integer, uuid, uuid, boolean) TO service_role;

-- 6. Atomic record_mock_part_submission RPC (locks all parts with FOR UPDATE + saves last_completed_listening_ids)
CREATE OR REPLACE FUNCTION public.record_mock_part_submission(
  p_user_id uuid,
  p_mode_key text,
  p_part text,
  p_new_answers jsonb DEFAULT '{}'::jsonb,
  p_cooldown_seconds integer DEFAULT 600
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.user_active_batches%ROWTYPE;
  v_meta jsonb;
  v_new_p1 boolean;
  v_new_p2 boolean;
  v_will_complete boolean;
  v_elapsed numeric;
  v_wait integer;
  v_merged_answers jsonb;
  v_exam_payload jsonb;
  v_active jsonb;
  v_seen jsonb;
  v_p2_questions jsonb;
  v_last_listening jsonb := '[]'::jsonb;
  v_next_ts timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: service_role required';
  END IF;

  SELECT * INTO v_row
  FROM public.user_active_batches
  WHERE user_id = p_user_id
    AND mode_key = p_mode_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'NOT_FOUND');
  END IF;

  v_meta := COALESCE(v_row.metadata, '{}'::jsonb);
  v_new_p1 := COALESCE((v_meta->>'part1_submitted')::boolean, false) OR (lower(COALESCE(p_part, '')) IN ('1', 'both'));
  v_new_p2 := COALESCE((v_meta->>'part2_submitted')::boolean, false) OR (lower(COALESCE(p_part, '')) IN ('2', 'both'));
  v_will_complete := v_new_p1 AND v_new_p2;

  IF v_will_complete THEN
    v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_row.batch_issued_at));
    IF v_elapsed < p_cooldown_seconds THEN
      v_wait := CEIL(p_cooldown_seconds - v_elapsed)::integer;
      RETURN jsonb_build_object('status', 'PACE_LIMIT', 'wait_seconds', GREATEST(1, v_wait));
    END IF;
  END IF;

  v_merged_answers := COALESCE(v_meta->'submitted_answers', '{}'::jsonb) || COALESCE(p_new_answers, '{}'::jsonb);
  v_exam_payload := COALESCE(v_meta->'exam_payload', '{}'::jsonb);

  v_active := COALESCE(v_row.active_ids, '[]'::jsonb);
  v_seen := COALESCE(v_row.seen_ids, '[]'::jsonb);
  v_next_ts := v_row.batch_issued_at;

  v_meta := v_meta || jsonb_build_object(
    'part1_submitted', v_new_p1,
    'part2_submitted', v_new_p2,
    'completed', v_will_complete,
    'submitted_answers', v_merged_answers
  );

  IF v_will_complete THEN
    v_p2_questions := COALESCE(v_exam_payload->'part2'->'questions', v_exam_payload->'part2_listening', '[]'::jsonb);
    SELECT COALESCE(jsonb_agg(DISTINCT q->>'id'), '[]'::jsonb)
    INTO v_last_listening
    FROM jsonb_array_elements(v_p2_questions) AS q
    WHERE q ? 'id';

    SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb)
    INTO v_seen
    FROM (
      SELECT elem FROM jsonb_array_elements_text(v_seen) AS elem
      UNION ALL
      SELECT elem FROM jsonb_array_elements_text(v_active) AS elem
    ) s;

    v_active := '[]'::jsonb;
    v_meta := (v_meta - 'exam_payload' - 'submitted_answers') || jsonb_build_object(
      'last_completed_listening_ids', v_last_listening
    );
    v_next_ts := NOW();
  END IF;

  UPDATE public.user_active_batches
  SET active_ids = v_active,
      seen_ids = v_seen,
      batch_issued_at = v_next_ts,
      metadata = v_meta,
      updated_at = NOW()
  WHERE user_id = p_user_id AND mode_key = p_mode_key;

  RETURN jsonb_build_object(
    'status', 'OK',
    'part1_submitted', v_new_p1,
    'part2_submitted', v_new_p2,
    'completed', v_will_complete,
    'merged_answers', v_merged_answers,
    'exam_payload', v_exam_payload
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_mock_part_submission(uuid, text, text, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_mock_part_submission(uuid, text, text, jsonb, integer) TO service_role;
