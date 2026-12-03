-- Phase 25 [MED-07, LOW-03, MED-05]:
-- 1. Drop dead insecure RPC (change_user_email) and lock down unused admin/deck RPCs.
-- 2. Commit & harden all remaining public RPCs (SET search_path = public, auth.uid() checks, least-privilege ACLs).
-- 3. Commit public views (global_leaderboard, public_suggestions_view, user_suggestion_votes_view) in migrations.
-- 4. Add FOR UPDATE lock on quiz_sessions in award_quiz_xp [LOW-03].
-- 5. Add atomic service_role practice lock RPCs (claim_practice_advance_slot, claim_switch_pass_slot) [MED-05].

-- ============================================================================
-- 1. Drop dead insecure RPC & revoke unused privileged RPCs
-- ============================================================================

DROP FUNCTION IF EXISTS public.change_user_email(text);

REVOKE ALL ON FUNCTION public.bulk_update_kanji_data(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_update_kanji_data(jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.get_random_deck(text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_random_deck(text, text, text, integer) TO service_role;

-- ============================================================================
-- 2. Harden & commit social, badge, admin, and search RPCs [MED-07]
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_update_suggestion_status(
  p_suggestion_id uuid,
  p_status suggestion_status
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR v_user_id <> 'cf804aee-175d-4bc7-b9e5-a1d33741eca4'::uuid THEN
    RAISE EXCEPTION 'Unauthorized. Only admin can perform this action.';
  END IF;

  UPDATE public.suggestions
  SET status = p_status, updated_at = NOW()
  WHERE id = p_suggestion_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_suggestion_status(uuid, suggestion_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_suggestion_status(uuid, suggestion_status) TO authenticated;

CREATE OR REPLACE FUNCTION public.check_and_award_badges()
RETURNS TABLE(unlocked_badge_id uuid, badge_name text, badge_icon text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id uuid := auth.uid();
  v_xp int;
  v_streak int;
  v_n5_mastered int;
  v_srs_burned int;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT xp, streak INTO v_xp, v_streak
  FROM public.profiles
  WHERE id = caller_id;

  SELECT COUNT(*) INTO v_n5_mastered
  FROM public.user_item_progress
  WHERE user_id = caller_id
    AND is_mastered = true
    AND item_id IN (
      SELECT id FROM public.kanji_data WHERE jlpt_level = 'N5'
      UNION ALL
      SELECT id FROM public.vocabulary_questions WHERE jlpt_level = 'N5'
      UNION ALL
      SELECT id FROM public.grammar_questions WHERE jlpt_level = 'N5'
    );

  SELECT COUNT(*) INTO v_srs_burned
  FROM public.user_item_progress
  WHERE user_id = caller_id AND srs_level >= 9;

  RETURN QUERY
  WITH newly_unlocked AS (
    INSERT INTO public.user_badges (user_id, badge_id)
    SELECT caller_id, b.id
    FROM public.badges b
    LEFT JOIN public.user_badges ub ON ub.badge_id = b.id AND ub.user_id = caller_id
    WHERE ub.id IS NULL
      AND (
        (b.condition_type = 'xp' AND v_xp >= b.condition_value) OR
        (b.condition_type = 'streak' AND v_streak >= b.condition_value) OR
        (b.condition_type = 'level_mastery_n5' AND v_n5_mastered >= b.condition_value) OR
        (b.condition_type = 'srs_burns' AND v_srs_burned >= b.condition_value)
      )
    RETURNING badge_id
  )
  SELECT nu.badge_id, b.name, b.icon
  FROM newly_unlocked nu
  JOIN public.badges b ON b.id = nu.badge_id;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_award_badges() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_and_award_badges() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_friends(current_user_id uuid)
RETURNS TABLE(id uuid, username text, avatar_url text, discriminator text, level integer, xp integer)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_auth_id uuid := auth.uid();
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_auth_id IS NULL THEN
      RAISE EXCEPTION 'Not authenticated';
    END IF;
    current_user_id := v_auth_id;
  ELSE
    current_user_id := coalesce(current_user_id, v_auth_id);
  END IF;

  RETURN QUERY
  SELECT p.id, p.username, p.avatar_url, p.discriminator, p.level, p.xp
  FROM public.profiles p
  JOIN public.friendships f ON (
    (f.requester_id = current_user_id AND f.addressee_id = p.id)
    OR (f.requester_id = p.id AND f.addressee_id = current_user_id)
  )
  WHERE f.status = 'accepted' AND p.id <> current_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_friends(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_friends(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_pending_requests(current_user_id uuid)
RETURNS TABLE(friendship_id uuid, requester_id uuid, username text, avatar_url text, discriminator text)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_auth_id uuid := auth.uid();
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_auth_id IS NULL THEN
      RAISE EXCEPTION 'Not authenticated';
    END IF;
    current_user_id := v_auth_id;
  ELSE
    current_user_id := coalesce(current_user_id, v_auth_id);
  END IF;

  RETURN QUERY
  SELECT f.id AS friendship_id, f.requester_id, p.username, p.avatar_url, p.discriminator
  FROM public.friendships f
  JOIN public.profiles p ON p.id = f.requester_id
  WHERE f.addressee_id = current_user_id AND f.status = 'pending';
END;
$$;

REVOKE ALL ON FUNCTION public.get_pending_requests(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pending_requests(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_leaderboard_state(caller_id uuid)
RETURNS json
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_auth_id uuid := auth.uid();
  top_users json;
  caller_rank_data json;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_auth_id IS NULL THEN
      RAISE EXCEPTION 'Not authenticated';
    END IF;
    caller_id := v_auth_id;
  ELSE
    caller_id := coalesce(caller_id, v_auth_id);
  END IF;

  WITH ranked_users AS (
    SELECT id, username, avatar_url, level, xp, streak,
           RANK() OVER (ORDER BY xp DESC) AS rank
    FROM public.global_leaderboard
  )
  SELECT json_agg(row_to_json(ru)) INTO top_users
  FROM (SELECT * FROM ranked_users LIMIT 50) ru;

  WITH ranked_users AS (
    SELECT id, username, avatar_url, level, xp, streak,
           RANK() OVER (ORDER BY xp DESC) AS rank
    FROM public.global_leaderboard
  )
  SELECT row_to_json(ru) INTO caller_rank_data
  FROM ranked_users ru
  WHERE id = caller_id;

  RETURN json_build_object(
    'top_50', COALESCE(top_users, '[]'::json),
    'caller', caller_rank_data
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_leaderboard_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_leaderboard_state(uuid) TO authenticated, service_role;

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
  privacy_setting text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
         CASE
           WHEN p.id = caller_id THEN p.xp
           WHEN p.privacy_setting = 'public' THEN p.xp
           WHEN p.privacy_setting = 'friends_only' AND is_friend THEN p.xp
           ELSE NULL::int
         END AS xp,
         CASE
           WHEN p.id = caller_id THEN p.streak
           WHEN p.privacy_setting = 'public' THEN p.streak
           WHEN p.privacy_setting = 'friends_only' AND is_friend THEN p.streak
           ELSE NULL::int
         END AS streak,
         p.last_active, p.discriminator, p.privacy_setting
  FROM public.profiles p
  WHERE p.id = target_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_profile_safely(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_safely(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.search_users(search_query text, current_user_id uuid)
RETURNS TABLE(id uuid, username text, avatar_url text, discriminator text, friendship_status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hash_pos int;
  search_username text;
  search_discriminator text;
  v_auth_id uuid := auth.uid();
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_auth_id IS NULL THEN
      RAISE EXCEPTION 'Not authenticated';
    END IF;
    current_user_id := v_auth_id;
  ELSE
    current_user_id := coalesce(current_user_id, v_auth_id);
  END IF;

  search_query := trim(coalesce(search_query, ''));
  IF length(search_query) = 0 THEN
    RETURN;
  END IF;
  hash_pos := strpos(search_query, '#');

  IF hash_pos > 0 THEN
    search_username := trim(left(search_query, hash_pos - 1));
    search_discriminator := trim(substring(search_query FROM hash_pos + 1));

    RETURN QUERY
    SELECT p.id, p.username, p.avatar_url, p.discriminator, f.status AS friendship_status
    FROM public.profiles p
    LEFT JOIN public.friendships f ON (
      (f.requester_id = current_user_id AND f.addressee_id = p.id)
      OR (f.requester_id = p.id AND f.addressee_id = current_user_id)
    )
    WHERE p.id <> current_user_id
      AND lower(p.username) = lower(search_username)
      AND p.discriminator = search_discriminator
    LIMIT 1;
  ELSE
    RETURN QUERY
    SELECT p.id, p.username, p.avatar_url, p.discriminator, f.status AS friendship_status
    FROM public.profiles p
    LEFT JOIN public.friendships f ON (
      (f.requester_id = current_user_id AND f.addressee_id = p.id)
      OR (f.requester_id = p.id AND f.addressee_id = current_user_id)
    )
    WHERE p.id <> current_user_id
      AND p.username ILIKE '%' || search_query || '%'
    ORDER BY
      CASE WHEN lower(p.username) = lower(search_query) THEN 0 ELSE 1 END,
      CASE WHEN lower(p.username) LIKE lower(search_query) || '%' THEN 0 ELSE 1 END,
      p.username
    LIMIT 20;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.search_users(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_users(text, uuid) TO authenticated, service_role;

-- Pin search_path & least-privilege ACLs on trigger helpers and dictionary search RPCs
ALTER FUNCTION public.prevent_friendship_participant_change() SET search_path = public;
ALTER FUNCTION public.protect_profile_progression_columns() SET search_path = public;
ALTER FUNCTION public.sanitize_text_inputs() SET search_path = public;
ALTER FUNCTION public.search_kanji_cards(text, text, integer, integer) SET search_path = public;
ALTER FUNCTION public.search_grammar_cards(text, text, text, integer, integer) SET search_path = public;
ALTER FUNCTION public.search_vocabulary_cards(text, text, text, integer, integer) SET search_path = public;

REVOKE ALL ON FUNCTION public.prevent_friendship_participant_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_progression_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sanitize_text_inputs() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.search_kanji_cards(text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_kanji_cards(text, text, integer, integer) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.search_grammar_cards(text, text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_grammar_cards(text, text, text, integer, integer) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.search_vocabulary_cards(text, text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_vocabulary_cards(text, text, text, integer, integer) TO anon, authenticated;

-- ============================================================================
-- 3. Commit public views into versioned migrations [MED-07]
-- ============================================================================

CREATE OR REPLACE VIEW public.global_leaderboard
WITH (security_invoker = true) AS
SELECT id, username, avatar_url, level, xp, streak
FROM public.profiles
WHERE privacy_setting = 'public'::text
ORDER BY xp DESC;

CREATE OR REPLACE VIEW public.user_suggestion_votes_view
WITH (security_invoker = true) AS
SELECT suggestion_id, vote_value
FROM public.suggestion_votes
WHERE user_id = auth.uid();

-- Intentionally omits user_id when is_anonymous = true; runs as view owner to expose non-PII public board
CREATE OR REPLACE VIEW public.public_suggestions_view AS
SELECT s.id,
       s.title,
       s.description,
       s.status,
       s.upvotes,
       s.downvotes,
       s.created_at,
       s.is_anonymous,
       CASE WHEN s.is_anonymous THEN 'Anonymous'::text ELSE p.username END AS author_username,
       CASE WHEN s.is_anonymous THEN NULL::text ELSE p.avatar_url END AS author_avatar_url,
       CASE WHEN s.is_anonymous THEN NULL::uuid ELSE p.id END AS author_id,
       (s.upvotes - s.downvotes)::double precision /
         pow(EXTRACT(epoch FROM now() - s.created_at) / 3600.0 + 2.0, 1.5)::double precision AS hot_score
FROM public.suggestions s
LEFT JOIN public.profiles p ON s.user_id = p.id;

-- ============================================================================
-- 4. Add FOR UPDATE row lock on quiz_sessions in award_quiz_xp [LOW-03]
-- ============================================================================

CREATE OR REPLACE FUNCTION public.award_quiz_xp(p_session_id uuid, xp_to_add integer)
RETURNS TABLE(new_xp integer, new_level integer, new_streak integer, xp_added integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id uuid := auth.uid();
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
  IF caller_id IS NULL AND COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Not authenticated';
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
  max_theoretical_xp := LEAST(session_record.max_cards * 10, time_elapsed_seconds * 10);

  calc_xp_to_add := LEAST(xp_to_add, max_theoretical_xp, 500);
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
$$;

REVOKE ALL ON FUNCTION public.award_quiz_xp(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_quiz_xp(uuid, integer) TO authenticated;

-- ============================================================================
-- 5. Atomic practice pace & switch pass lock RPCs (service_role only) [MED-05]
-- ============================================================================

CREATE OR REPLACE FUNCTION public.claim_practice_advance_slot(
  p_user_id uuid,
  p_mode_key text,
  p_completed_count integer,
  p_pace_seconds numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.user_active_batches%ROWTYPE;
  v_now timestamptz := NOW();
  v_elapsed numeric;
  v_min_required numeric;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: service_role required';
  END IF;

  SELECT * INTO v_row
  FROM public.user_active_batches
  WHERE user_id = p_user_id AND mode_key = p_mode_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'NOT_FOUND');
  END IF;

  v_elapsed := EXTRACT(EPOCH FROM (v_now - COALESCE(v_row.batch_issued_at, v_now)));
  v_min_required := GREATEST(0, p_completed_count) * GREATEST(0, p_pace_seconds);
  IF v_elapsed < v_min_required THEN
    RETURN jsonb_build_object(
      'status', 'PACE_LIMIT',
      'wait_seconds', ROUND((v_min_required - v_elapsed)::numeric, 1)
    );
  END IF;

  UPDATE public.user_active_batches
  SET batch_issued_at = v_now, updated_at = v_now
  WHERE user_id = p_user_id AND mode_key = p_mode_key;

  RETURN jsonb_build_object(
    'status', 'OK',
    'active_ids', COALESCE(to_jsonb(v_row.active_ids), '[]'::jsonb),
    'seen_ids', COALESCE(to_jsonb(v_row.seen_ids), '[]'::jsonb),
    'metadata', COALESCE(v_row.metadata, '{}'::jsonb),
    'batch_issued_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_practice_advance_slot(uuid, text, integer, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_practice_advance_slot(uuid, text, integer, numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_switch_pass_slot(
  p_user_id uuid,
  p_cooldown_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.user_switch_passes%ROWTYPE;
  v_now timestamptz := NOW();
  v_elapsed numeric;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: service_role required';
  END IF;

  INSERT INTO public.user_switch_passes (user_id, last_free_switch_at)
  VALUES (p_user_id, NULL)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_row
  FROM public.user_switch_passes
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_row.last_free_switch_at IS NOT NULL THEN
    v_elapsed := EXTRACT(EPOCH FROM (v_now - v_row.last_free_switch_at));
    IF v_elapsed < p_cooldown_seconds THEN
      RETURN jsonb_build_object(
        'status', 'SWITCH_COOLDOWN',
        'remaining_seconds', CEIL(p_cooldown_seconds - v_elapsed)::integer
      );
    END IF;
  END IF;

  UPDATE public.user_switch_passes
  SET last_free_switch_at = v_now, updated_at = v_now
  WHERE user_id = p_user_id;

  RETURN jsonb_build_object(
    'status', 'OK',
    'last_free_switch_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_switch_pass_slot(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_switch_pass_slot(uuid, integer) TO service_role;
