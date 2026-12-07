-- Phase 5 Security Remediation (Round 6): MED-04, MED-05, MED-07, INFO-01
-- 1. Least-privilege table grants across schema public.
-- 2. Replace public_suggestions_view with get_public_suggestions(p_statuses text[]) RPC masking private/anonymous authors.
-- 3. Replace hardcoded admin UUID checks with auth.users.raw_app_meta_data->>'role' = 'admin'.
-- 4. Isolate pg_trgm in extensions schema + add dictionary_senses trigram GIN index & wildcard escaping.

-- 1. Table privilege lockdown (MED-04)
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

REVOKE INSERT, UPDATE, DELETE ON
  public.daily_quests_pool,
  public.furigana_cache,
  public.global_leaderboard,
  public.user_suggestion_votes_view,
  public.quiz_sessions,
  public.user_active_batches,
  public.user_active_quests,
  public.user_switch_passes
FROM PUBLIC, anon, authenticated;

-- 2. Replace public_suggestions_view with privacy-aware RPC (MED-04)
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
      WHEN s.is_anonymous OR COALESCE(p.privacy_setting, 'public') = 'private' THEN 'Anonymous'::text
      ELSE p.username
    END AS author_username,
    CASE
      WHEN s.is_anonymous OR COALESCE(p.privacy_setting, 'public') = 'private' THEN NULL::text
      ELSE p.avatar_url
    END AS author_avatar_url,
    CASE
      WHEN s.is_anonymous OR COALESCE(p.privacy_setting, 'public') = 'private' THEN NULL::uuid
      ELSE p.id
    END AS author_id,
    ((s.upvotes - s.downvotes)::double precision / pow(((EXTRACT(epoch FROM (now() - s.created_at)) / 3600.0) + 2.0), 1.5)::double precision) AS hot_score
  FROM public.suggestions s
  LEFT JOIN public.profiles p ON s.user_id = p.id
  WHERE p_statuses IS NULL
     OR s.status::text = ANY(p_statuses)
  ORDER BY s.created_at DESC;
$function$;

REVOKE ALL ON FUNCTION public.get_public_suggestions(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_suggestions(text[]) TO anon, authenticated, service_role;

DROP VIEW IF EXISTS public.public_suggestions_view;

-- 3. App-metadata admin claim enforcement (MED-05)
UPDATE auth.users
SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
WHERE id = '78ea22dc-2de3-45c9-91b3-d77677846742'::uuid;

CREATE OR REPLACE FUNCTION public.admin_update_suggestion_status(p_suggestion_id uuid, p_status suggestion_status)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
BEGIN
  IF COALESCE(auth.role(), '') = 'service_role' THEN
    v_is_admin := true;
  ELSIF v_user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM auth.users u
      WHERE u.id = v_user_id
        AND COALESCE(u.raw_app_meta_data ->> 'role', '') = 'admin'
    ) INTO v_is_admin;
  END IF;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Unauthorized. Only admin can perform this action.';
  END IF;

  UPDATE public.suggestions
  SET status = p_status, updated_at = NOW()
  WHERE id = p_suggestion_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_suggestion_status(uuid, suggestion_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_suggestion_status(uuid, suggestion_status) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.bulk_update_kanji_data(payload jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_auth_id uuid := auth.uid();
  v_is_admin boolean := false;
  item jsonb;
  v_kanji text;
  v_jlpt text;
  v_readings text[];
  v_meanings text[];
  v_ex_ja text;
  v_ex_ro text;
  v_ex_en text;
BEGIN
  IF COALESCE(auth.role(), '') = 'service_role' THEN
    v_is_admin := true;
  ELSIF v_auth_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM auth.users u
      WHERE u.id = v_auth_id
        AND COALESCE(u.raw_app_meta_data ->> 'role', '') = 'admin'
    ) INTO v_is_admin;
  END IF;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Unauthorized: Admin access required.';
  END IF;

  FOR item IN SELECT * FROM jsonb_array_elements(payload)
  LOOP
    v_kanji := item->>'kanji';
    v_jlpt := item->>'jlpt_level';

    SELECT array_agg(val) INTO v_readings FROM jsonb_array_elements_text(item->'readings') AS val;
    SELECT array_agg(val) INTO v_meanings FROM jsonb_array_elements_text(item->'meanings') AS val;

    v_ex_ja := item->>'example_ja';
    v_ex_ro := item->>'example_ro';
    v_ex_en := item->>'example_en';

    UPDATE public.kanji_data
    SET
      jlpt_level = v_jlpt,
      readings = v_readings,
      meanings = v_meanings,
      example_ja = v_ex_ja,
      example_ro = v_ex_ro,
      example_en = v_ex_en
    WHERE kanji = v_kanji;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.bulk_update_kanji_data(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_update_kanji_data(jsonb) TO service_role;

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

-- 4. Move pg_trgm to extensions & harden dictionary search against wildcard DoS (INFO-01 & MED-07)
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO postgres, anon, authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pg_trgm' AND n.nspname <> 'extensions'
  ) THEN
    ALTER EXTENSION pg_trgm SET SCHEMA extensions;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.immutable_join_text(arr text[])
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO ''
AS $function$
  SELECT COALESCE(pg_catalog.array_to_string(arr, ' '), '');
$function$;

REVOKE ALL ON FUNCTION public.immutable_join_text(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.immutable_join_text(text[]) TO service_role;

ALTER TABLE public.dictionary_senses
  ADD COLUMN IF NOT EXISTS glosses_text text
  GENERATED ALWAYS AS (public.immutable_join_text(glosses)) STORED;

CREATE INDEX IF NOT EXISTS dict_senses_glosses_trgm_idx
  ON public.dictionary_senses USING gin (glosses_text extensions.gin_trgm_ops);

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
