-- Support Flexible Mock Exam partial-submit sticky retention:
-- Unanswered questions stay sticky in exam_payload/active_ids; answered questions
-- are pruned from the active sheet (correct cleared from shared pools, wrong kept sticky).

DROP FUNCTION IF EXISTS public.record_mock_part_submission(uuid, text, text, jsonb, integer);

CREATE OR REPLACE FUNCTION public.record_mock_part_submission(
  p_user_id uuid,
  p_mode_key text,
  p_part text,
  p_new_answers jsonb DEFAULT '{}'::jsonb,
  p_cooldown_seconds integer DEFAULT 600,
  p_partial_prune boolean DEFAULT false,
  p_pace_seconds numeric DEFAULT 2.5
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.user_active_batches%ROWTYPE;
  v_meta jsonb;
  v_exam_payload jsonb;
  v_pre_prune_payload jsonb;
  v_p1_questions jsonb;
  v_p2_questions jsonb;
  v_rem_p1 jsonb;
  v_rem_p2 jsonb;
  v_new_p1 boolean;
  v_new_p2 boolean;
  v_will_complete boolean;
  v_elapsed numeric;
  v_wait integer;
  v_merged_answers jsonb;
  v_active jsonb;
  v_seen jsonb;
  v_last_listening jsonb := '[]'::jsonb;
  v_answered_p2_ids jsonb := '[]'::jsonb;
  v_answered_ids text[] := ARRAY[]::text[];
  v_answered_count integer := 0;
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
  v_exam_payload := COALESCE(v_meta->'exam_payload', '{}'::jsonb);
  v_pre_prune_payload := v_exam_payload;
  v_p1_questions := COALESCE(v_exam_payload->'part1'->'questions', '[]'::jsonb);
  v_p2_questions := COALESCE(v_exam_payload->'part2'->'questions', v_exam_payload->'part2_listening', '[]'::jsonb);
  v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_row.batch_issued_at));

  IF p_partial_prune THEN
    SELECT COALESCE(array_agg(k), ARRAY[]::text[])
    INTO v_answered_ids
    FROM (
      SELECT kv.key AS k
      FROM jsonb_each_text(COALESCE(p_new_answers, '{}'::jsonb)) AS kv
      WHERE btrim(COALESCE(kv.value, '')) <> ''
        AND (
          (lower(COALESCE(p_part, '')) IN ('1', 'both') AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(v_p1_questions) AS q WHERE q->>'id' = kv.key
          ))
          OR
          (lower(COALESCE(p_part, '')) IN ('2', 'both') AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(v_p2_questions) AS q WHERE q->>'id' = kv.key
          ))
        )
    ) sub;

    v_answered_count := COALESCE(array_length(v_answered_ids, 1), 0);
    IF v_answered_count > 0 AND v_elapsed < (v_answered_count * p_pace_seconds) THEN
      v_wait := CEIL((v_answered_count * p_pace_seconds) - v_elapsed)::integer;
      RETURN jsonb_build_object('status', 'PACE_LIMIT', 'wait_seconds', GREATEST(1, v_wait));
    END IF;

    IF lower(COALESCE(p_part, '')) IN ('1', 'both') THEN
      SELECT COALESCE(jsonb_agg(q), '[]'::jsonb)
      INTO v_rem_p1
      FROM jsonb_array_elements(v_p1_questions) AS q
      WHERE NOT (COALESCE(q->>'id', '') = ANY(v_answered_ids));
    ELSE
      v_rem_p1 := v_p1_questions;
    END IF;

    IF lower(COALESCE(p_part, '')) IN ('2', 'both') THEN
      SELECT COALESCE(jsonb_agg(q), '[]'::jsonb)
      INTO v_rem_p2
      FROM jsonb_array_elements(v_p2_questions) AS q
      WHERE NOT (COALESCE(q->>'id', '') = ANY(v_answered_ids));

      SELECT COALESCE(jsonb_agg(DISTINCT q->>'id'), '[]'::jsonb)
      INTO v_answered_p2_ids
      FROM jsonb_array_elements(v_p2_questions) AS q
      WHERE (q->>'id') = ANY(v_answered_ids);
    ELSE
      v_rem_p2 := v_p2_questions;
    END IF;

    v_new_p1 := jsonb_array_length(v_rem_p1) = 0;
    v_new_p2 := jsonb_array_length(v_rem_p2) = 0;
    v_will_complete := v_new_p1 AND v_new_p2;

    v_merged_answers := COALESCE(v_meta->'submitted_answers', '{}'::jsonb) || COALESCE(p_new_answers, '{}'::jsonb);

    SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb)
    INTO v_last_listening
    FROM (
      SELECT elem FROM jsonb_array_elements_text(COALESCE(v_meta->'last_completed_listening_ids', '[]'::jsonb)) AS elem
      UNION ALL
      SELECT elem FROM jsonb_array_elements_text(v_answered_p2_ids) AS elem
    ) s;

    IF jsonb_typeof(v_exam_payload->'part1') = 'object' THEN
      v_exam_payload := jsonb_set(v_exam_payload, '{part1,questions}', v_rem_p1, true);
    END IF;
    IF jsonb_typeof(v_exam_payload->'part2') = 'object' THEN
      v_exam_payload := jsonb_set(v_exam_payload, '{part2,questions}', v_rem_p2, true);
    END IF;

    SELECT COALESCE(jsonb_agg(q->>'id'), '[]'::jsonb)
    INTO v_active
    FROM (
      SELECT q FROM jsonb_array_elements(v_rem_p1) AS q
      UNION ALL
      SELECT q FROM jsonb_array_elements(v_rem_p2) AS q
    ) all_rem
    WHERE q ? 'id';

    SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb)
    INTO v_seen
    FROM (
      SELECT elem FROM jsonb_array_elements_text(COALESCE(v_row.seen_ids, '[]'::jsonb)) AS elem
      UNION ALL
      SELECT unnest(v_answered_ids) AS elem
    ) s;

    v_next_ts := CASE WHEN v_answered_count > 0 THEN NOW() ELSE v_row.batch_issued_at END;
    v_meta := v_meta || jsonb_build_object(
      'part1_submitted', v_new_p1,
      'part2_submitted', v_new_p2,
      'completed', v_will_complete,
      'submitted_answers', v_merged_answers,
      'exam_payload', v_exam_payload,
      'last_completed_listening_ids', v_last_listening
    );

    IF v_will_complete THEN
      v_active := '[]'::jsonb;
      v_meta := v_meta - 'exam_payload' - 'submitted_answers';
    END IF;
  ELSE
    v_new_p1 := COALESCE((v_meta->>'part1_submitted')::boolean, false) OR (lower(COALESCE(p_part, '')) IN ('1', 'both'));
    v_new_p2 := COALESCE((v_meta->>'part2_submitted')::boolean, false) OR (lower(COALESCE(p_part, '')) IN ('2', 'both'));
    v_will_complete := v_new_p1 AND v_new_p2;

    IF v_will_complete THEN
      IF v_elapsed < p_cooldown_seconds THEN
        v_wait := CEIL(p_cooldown_seconds - v_elapsed)::integer;
        RETURN jsonb_build_object('status', 'PACE_LIMIT', 'wait_seconds', GREATEST(1, v_wait));
      END IF;
    END IF;

    v_merged_answers := COALESCE(v_meta->'submitted_answers', '{}'::jsonb) || COALESCE(p_new_answers, '{}'::jsonb);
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
  END IF;

  UPDATE public.user_active_batches
  SET active_ids = v_active,
      seen_ids = v_seen,
      batch_issued_at = v_next_ts,
      metadata = v_meta,
      updated_at = NOW()
  WHERE user_id = p_user_id
    AND mode_key = p_mode_key;

  RETURN jsonb_build_object(
    'status', 'OK',
    'part1_submitted', v_new_p1,
    'part2_submitted', v_new_p2,
    'completed', v_will_complete,
    'remaining_part1_count', COALESCE(jsonb_array_length(v_rem_p1), CASE WHEN v_new_p1 THEN 0 ELSE jsonb_array_length(v_p1_questions) END),
    'remaining_part2_count', COALESCE(jsonb_array_length(v_rem_p2), CASE WHEN v_new_p2 THEN 0 ELSE jsonb_array_length(v_p2_questions) END),
    'merged_answers', v_merged_answers,
    'exam_payload', v_pre_prune_payload
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_mock_part_submission(uuid, text, text, jsonb, integer, boolean, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_mock_part_submission(uuid, text, text, jsonb, integer, boolean, numeric) TO service_role;
