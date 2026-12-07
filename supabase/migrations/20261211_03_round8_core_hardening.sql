-- Round 8 Core Security Hardening Migration
-- Fixes:
--   HIGH-01: Prevent cross-session card replay (mark graded_ids/revealed_ids on grade & reveal)
--            + enforce one-time XP per srs_reviews row in SRS mode
--   HIGH-04: Revoke client SELECT on internal user_active_batches (protects mock_exam.metadata.exam_payload)
--   MED-01:  Add pg_advisory_xact_lock to submit_suggestion and start_quiz_session
--   MED-02:  Mask friends_only authors in get_public_suggestions (<> 'public')
--   LOW-01:  Revoke residual anon SELECT grants on user-scoped tables & view

ALTER TABLE public.srs_reviews
  ADD COLUMN IF NOT EXISTS xp_awarded boolean NOT NULL DEFAULT false;

-- 1. HIGH-01: Atomic graded-item consumption across sessions + SRS one-time XP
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

-- 2. MED-01: Advisory locks on start_quiz_session and submit_suggestion
CREATE OR REPLACE FUNCTION public.start_quiz_session(p_card_amount integer, p_category text DEFAULT 'random'::text)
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

  PERFORM pg_advisory_xact_lock(hashtext('start_quiz_session:' || v_user_id::text));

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

CREATE OR REPLACE FUNCTION public.submit_suggestion(p_title text, p_description text, p_is_anonymous boolean)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_user_id UUID;
    v_is_admin boolean := false;
    v_last_submission TIMESTAMPTZ;
    v_new_id UUID;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('submit_suggestion:' || v_user_id::text));

    SELECT EXISTS (
      SELECT 1
      FROM auth.users u
      WHERE u.id = v_user_id
        AND COALESCE(u.raw_app_meta_data ->> 'role', '') = 'admin'
    ) INTO v_is_admin;

    IF NOT v_is_admin THEN
        SELECT MAX(created_at) INTO v_last_submission
        FROM public.suggestions
        WHERE user_id = v_user_id;

        IF v_last_submission IS NOT NULL AND v_last_submission > NOW() - INTERVAL '24 hours' THEN
            RAISE EXCEPTION 'Rate limit exceeded: You can only submit one suggestion per 24 hours.';
        END IF;
    END IF;

    INSERT INTO public.suggestions (user_id, title, description, is_anonymous)
    VALUES (v_user_id, p_title, p_description, p_is_anonymous)
    RETURNING id INTO v_new_id;

    INSERT INTO public.suggestion_votes (suggestion_id, user_id, vote_value)
    VALUES (v_new_id, v_user_id, 1);

    UPDATE public.suggestions SET upvotes = upvotes + 1 WHERE id = v_new_id;

    RETURN v_new_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_suggestion(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_suggestion(text, text, boolean) TO authenticated, service_role;

-- 3. MED-02: Mask friends_only authors in get_public_suggestions
CREATE OR REPLACE FUNCTION public.get_public_suggestions(p_statuses text[] DEFAULT NULL::text[])
RETURNS TABLE(
  id uuid,
  title text,
  description text,
  status suggestion_status,
  upvotes integer,
  downvotes integer,
  created_at timestamp with time zone,
  is_anonymous boolean,
  author_username text,
  author_avatar_url text,
  author_id uuid,
  hot_score double precision
)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    s.id,
    s.title,
    s.description,
    s.status,
    s.upvotes,
    s.downvotes,
    s.created_at,
    s.is_anonymous,
    CASE
      WHEN s.is_anonymous OR COALESCE(p.privacy_setting, 'public') <> 'public' THEN 'Anonymous'::text
      ELSE p.username
    END AS author_username,
    CASE
      WHEN s.is_anonymous OR COALESCE(p.privacy_setting, 'public') <> 'public' THEN NULL::text
      ELSE p.avatar_url
    END AS author_avatar_url,
    CASE
      WHEN s.is_anonymous OR COALESCE(p.privacy_setting, 'public') <> 'public' THEN NULL::uuid
      ELSE p.id
    END AS author_id,
    ((s.upvotes - s.downvotes)::double precision / pow(((EXTRACT(epoch FROM (now() - s.created_at)) / 3600.0) + 2.0), 1.5)::double precision) AS hot_score
  FROM public.suggestions s
  LEFT JOIN public.profiles p ON s.user_id = p.id
  WHERE p_statuses IS NULL
     OR s.status::text = ANY(p_statuses)
  ORDER BY s.created_at DESC;
$function$;

-- 4. HIGH-04 + LOW-01: Revoke client SELECT on internal user_active_batches & anon SELECT on user-scoped tables
REVOKE SELECT ON public.user_active_batches FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Users can view own active batches" ON public.user_active_batches;

REVOKE SELECT ON
  public.friendships,
  public.quiz_sessions,
  public.srs_reviews,
  public.suggestion_votes,
  public.suggestions,
  public.user_active_quests,
  public.user_item_progress,
  public.user_switch_passes,
  public.user_suggestion_votes_view
FROM anon;
