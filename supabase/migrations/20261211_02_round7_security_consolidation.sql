-- Round 7 Security Remediation — Phase 3: Consolidated Database Lockdown & Dead RPC Cleanup
-- Covers: HIGH-02, MED-02, LOW-01, INFO-02, Silent Bug #5, Trap #2.3

-- ============================================================================
-- 1. Re-assert Round 6 hardened functions (MED-02)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.check_email_in_use(target_email text, exclude_user_id uuid DEFAULT NULL::uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE (
      lower(u.email) = lower(trim(target_email))
      OR lower(u.raw_app_meta_data->>'secondary_email') = lower(trim(target_email))
    )
      AND (exclude_user_id IS NULL OR u.id <> exclude_user_id)
  )
  OR EXISTS (
    SELECT 1
    FROM auth.identities i
    WHERE lower(i.identity_data->>'email') = lower(trim(target_email))
      AND (exclude_user_id IS NULL OR i.user_id <> exclude_user_id)
  );
$function$;

REVOKE ALL ON FUNCTION public.check_email_in_use(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_email_in_use(text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.search_dictionary_v2(
  query_text text DEFAULT ''::text,
  jlpt_filter text DEFAULT 'All'::text,
  offset_num integer DEFAULT 0,
  limit_num integer DEFAULT 24
)
RETURNS TABLE(
  id bigint,
  headword text,
  reading text,
  alt_forms text[],
  alt_readings text[],
  jlpt_level text,
  is_common boolean,
  freq_rank integer,
  senses jsonb,
  examples jsonb,
  kanji_breakdown jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_q TEXT := btrim(COALESCE(query_text, ''));
  v_esc TEXT;
  v_lvl TEXT := COALESCE(NULLIF(btrim(jlpt_filter), ''), 'All');
  v_limit INTEGER := LEAST(GREATEST(COALESCE(limit_num, 24), 1), 24);
  v_offset INTEGER := GREATEST(COALESCE(offset_num, 0), 0);
BEGIN
  IF v_q <> '' AND regexp_replace(v_q, '[%_\\]+', '', 'g') = '' THEN
    RETURN;
  END IF;

  v_esc := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');

  RETURN QUERY
  WITH matched AS (
    SELECT
      e.id,
      e.headword,
      e.reading,
      e.alt_forms,
      e.alt_readings,
      e.jlpt_level,
      e.is_common,
      e.freq_rank,
      CASE
        WHEN v_q = '' THEN 0
        WHEN lower(e.headword) = lower(v_q) OR lower(e.reading) = lower(v_q) THEN 0
        WHEN e.headword ILIKE (v_esc || '%') ESCAPE '\' OR e.reading ILIKE (v_esc || '%') ESCAPE '\' THEN 1
        WHEN e.headword ILIKE ('%' || v_esc || '%') ESCAPE '\' OR e.reading ILIKE ('%' || v_esc || '%') ESCAPE '\' THEN 2
        ELSE 3
      END AS match_rank
    FROM public.dictionary_entries e
    WHERE (
        v_lvl = 'All'
        OR (v_lvl = 'Unrated' AND e.jlpt_level IS NULL)
        OR e.jlpt_level = v_lvl
      )
      AND (
        v_q = ''
        OR e.headword ILIKE ('%' || v_esc || '%') ESCAPE '\'
        OR e.reading ILIKE ('%' || v_esc || '%') ESCAPE '\'
        OR EXISTS (
          SELECT 1
          FROM public.dictionary_senses s
          WHERE s.entry_id = e.id
            AND s.glosses_text ILIKE ('%' || v_esc || '%') ESCAPE '\'
        )
      )
    ORDER BY match_rank ASC, e.freq_rank ASC, e.id ASC
    OFFSET v_offset
    LIMIT v_limit
  )
  SELECT
    m.id,
    m.headword,
    m.reading,
    m.alt_forms,
    m.alt_readings,
    m.jlpt_level,
    m.is_common,
    m.freq_rank,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'order', s.sense_order,
          'pos', s.pos,
          'glosses', s.glosses,
          'tags', s.tags
        )
        ORDER BY s.sense_order ASC
      )
      FROM public.dictionary_senses s
      WHERE s.entry_id = m.id
    ), '[]'::jsonb) AS senses,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', ex.id,
          'order', ex.example_order,
          'jp_text', ex.jp_text,
          'en_text', ex.en_text
        )
        ORDER BY ex.example_order ASC
      )
      FROM public.dictionary_examples ex
      WHERE ex.entry_id = m.id
    ), '[]'::jsonb) AS examples,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'kanji', dk.kanji,
          'meanings', dk.meanings,
          'on_readings', dk.on_readings,
          'kun_readings', dk.kun_readings
        )
      )
      FROM public.dictionary_kanji dk
      WHERE dk.kanji = ANY(regexp_split_to_array(m.headword, ''))
    ), '[]'::jsonb) AS kanji_breakdown
  FROM matched m
  ORDER BY m.match_rank ASC, m.freq_rank ASC, m.id ASC;
END;
$function$;

REVOKE ALL ON FUNCTION public.search_dictionary_v2(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_dictionary_v2(text, text, integer, integer) TO service_role;

-- ============================================================================
-- 2. Lock public.suggestions & public.suggestion_votes to RPCs only (HIGH-02)
-- ============================================================================
REVOKE INSERT, UPDATE, DELETE ON public.suggestions, public.suggestion_votes FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Users can insert suggestions" ON public.suggestions;
DROP POLICY IF EXISTS "Users can delete own suggestions" ON public.suggestions;
DROP POLICY IF EXISTS "Users can vote" ON public.suggestion_votes;
DROP POLICY IF EXISTS "Users can remove vote" ON public.suggestion_votes;

CREATE OR REPLACE FUNCTION public.enforce_suggestion_insert_defaults()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(current_setting('role', true), '') <> 'service_role' THEN
    NEW.status := 'new';
    NEW.upvotes := 0;
    NEW.downvotes := 0;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_suggestion_insert_defaults() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_suggestion_insert_defaults() TO service_role;

DROP TRIGGER IF EXISTS trg_enforce_suggestion_insert_defaults ON public.suggestions;
CREATE TRIGGER trg_enforce_suggestion_insert_defaults
  BEFORE INSERT ON public.suggestions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_suggestion_insert_defaults();

-- ============================================================================
-- 3. Revoke residual excess table grants (LOW-01)
-- ============================================================================
REVOKE INSERT, UPDATE, DELETE ON public.friendships, public.profiles FROM PUBLIC, anon;
REVOKE DELETE ON public.profiles FROM authenticated;

-- ============================================================================
-- 4. Drop dead / orphaned RPCs (INFO-02, Silent Bug #5)
-- ============================================================================
DROP FUNCTION IF EXISTS public.protect_profile_fields();
DROP FUNCTION IF EXISTS public.check_and_award_badges();

-- ============================================================================
-- 5. Deterministic backfill of email_first_verified for existing profiles
-- ============================================================================
UPDATE auth.users u
SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb) || '{"email_first_verified": true}'::jsonb
WHERE EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)
  AND NOT COALESCE((u.raw_app_meta_data->>'email_first_verified')::boolean, false);
