-- Phase 8 [HIGH-01, HIGH-02, MED-03, INFO-01 + Live DB Integrity Fixes]:
-- 1. Lock user_active_quests & quiz_sessions against direct client writes; move progression to SECURITY DEFINER RPCs.
-- 2. Fix award_quiz_xp (SECURITY DEFINER) & claim_quest_reward (q.quest_id column name).
-- 3. Restrict suggestions & suggestion_votes direct SELECT to own rows (public reads use masked views).
-- 4. Restrict question-bank direct table SELECT to authenticated users.
-- 5. Add ON DELETE CASCADE to srs_reviews_user_id_fkey so GDPR account deletion succeeds.
-- 6. Tighten storage.objects UPDATE and profiles INSERT policies + pin search_path on SECURITY DEFINER functions.

-- ============================================================================
-- 1. [HIGH-01] Lock quiz_sessions & user_active_quests + fix progression RPCs
-- ============================================================================

REVOKE INSERT, UPDATE, DELETE ON public.quiz_sessions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.user_active_quests FROM anon, authenticated;

DROP POLICY IF EXISTS "Users manage their own sessions" ON public.quiz_sessions;
CREATE POLICY "Users can view own quiz sessions"
  ON public.quiz_sessions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Backend can insert active quests" ON public.user_active_quests;
DROP POLICY IF EXISTS "Users can update own active quests" ON public.user_active_quests;

CREATE OR REPLACE FUNCTION public.start_quiz_session(p_card_amount integer)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_cards integer;
  new_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_cards := LEAST(GREATEST(COALESCE(p_card_amount, 10), 1), 100);

  INSERT INTO public.quiz_sessions (user_id, max_cards)
  VALUES (v_user_id, v_cards)
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.award_quiz_xp(p_session_id uuid, xp_to_add integer)
RETURNS TABLE(new_xp integer, new_level integer, new_streak integer, xp_added integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id uuid := auth.uid();
  session_record record;
  time_elapsed_seconds integer;
  max_theoretical_xp integer;
  v_xp integer;
  v_streak integer;
  v_last_active timestamptz;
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
  WHERE id = p_session_id AND user_id = caller_id AND status = 'active';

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

CREATE OR REPLACE FUNCTION public.record_quest_progress(
  p_assigned_date date,
  p_category text,
  p_correct_count integer,
  p_max_streak integer,
  p_queue_length integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_date date := COALESCE(p_assigned_date, CURRENT_DATE);
  v_correct integer := LEAST(GREATEST(COALESCE(p_correct_count, 0), 0), 100);
  v_streak integer := LEAST(GREATEST(COALESCE(p_max_streak, 0), 0), 100);
  v_qlen integer := LEAST(GREATEST(COALESCE(p_queue_length, 1), 1), 100);
  v_cat_type text;
  q_rec record;
  v_new_progress integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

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
  FOR UPDATE OF q;

  IF v_quest_id IS NULL OR v_xp_reward IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Quest invalid, incomplete, or already claimed.');
  END IF;

  UPDATE public.user_active_quests
  SET is_claimed = true, is_completed = true
  WHERE id = p_active_quest_id;

  SELECT xp, level INTO v_current_xp, v_current_level FROM public.profiles WHERE id = v_user_id FOR UPDATE;
  v_new_xp := COALESCE(v_current_xp, 0) + v_xp_reward;

  v_new_level := 1;
  WHILE v_new_xp >= (v_new_level * 500) LOOP
    v_new_level := v_new_level + 1;
  END LOOP;
  v_new_level := GREATEST(COALESCE(v_current_level, 1), v_new_level);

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

REVOKE ALL ON FUNCTION public.assign_daily_quests(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_daily_quests(date) TO authenticated;
REVOKE ALL ON FUNCTION public.record_quest_progress(date, text, integer, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_quest_progress(date, text, integer, integer, integer) TO authenticated;

-- ============================================================================
-- 2. [HIGH-02] Restrict suggestions & suggestion_votes base table SELECT
-- ============================================================================

DROP POLICY IF EXISTS "Anyone can read suggestions" ON public.suggestions;
CREATE POLICY "Users can view own suggestions"
  ON public.suggestions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Anyone can read suggestion votes" ON public.suggestion_votes;
CREATE POLICY "Users can view own suggestion votes"
  ON public.suggestion_votes
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

ALTER FUNCTION public.cast_suggestion_vote(uuid, integer) SET search_path = public;
ALTER FUNCTION public.submit_suggestion(text, text, boolean) SET search_path = public;
ALTER FUNCTION public.submit_review(text, uuid, boolean) SET search_path = public;
ALTER FUNCTION public.protect_profile_fields() SET search_path = public;

-- ============================================================================
-- 3. [MED-03] Restrict question-bank direct table SELECT to authenticated
-- ============================================================================

DROP POLICY IF EXISTS "Allow public read access" ON public.comprehension_questions;
CREATE POLICY "Authenticated users can read comprehension_questions"
  ON public.comprehension_questions
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Allow public read access" ON public.grammar_questions;
CREATE POLICY "Authenticated users can read grammar_questions"
  ON public.grammar_questions
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Allow public read access" ON public.kanji_data;
CREATE POLICY "Authenticated users can read kanji_data"
  ON public.kanji_data
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Allow public read access" ON public.vocabulary_questions;
CREATE POLICY "Authenticated users can read vocabulary_questions"
  ON public.vocabulary_questions
  FOR SELECT
  TO authenticated
  USING (true);

-- ============================================================================
-- 4. [MED-04 Blocker] Fix srs_reviews FK to ON DELETE CASCADE
-- ============================================================================

ALTER TABLE public.srs_reviews
  DROP CONSTRAINT IF EXISTS srs_reviews_user_id_fkey;

ALTER TABLE public.srs_reviews
  ADD CONSTRAINT srs_reviews_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- ============================================================================
-- 5. [INFO-01] Tighten storage.objects UPDATE & profiles INSERT
-- ============================================================================

DROP POLICY IF EXISTS "Anyone can update their own avatar." ON storage.objects;
CREATE POLICY "Users can update their own avatar."
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND auth.uid() = owner
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users can insert their own profile." ON public.profiles;
CREATE POLICY "Users can insert their own profile."
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.enforce_profile_insert_defaults()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
     AND COALESCE(current_setting('role', true), '') <> 'service_role' THEN
    NEW.xp := 0;
    NEW.level := 1;
    NEW.streak := 0;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_profile_insert_defaults ON public.profiles;
CREATE TRIGGER trg_enforce_profile_insert_defaults
  BEFORE INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_profile_insert_defaults();
