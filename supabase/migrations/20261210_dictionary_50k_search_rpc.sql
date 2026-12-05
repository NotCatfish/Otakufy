CREATE INDEX IF NOT EXISTS dict_senses_glosses_gin_idx
  ON public.dictionary_senses USING GIN (glosses);

CREATE OR REPLACE FUNCTION public.search_dictionary_v2(
  query_text TEXT DEFAULT '',
  jlpt_filter TEXT DEFAULT 'All',
  offset_num INTEGER DEFAULT 0,
  limit_num INTEGER DEFAULT 24
)
RETURNS TABLE (
  id BIGINT,
  headword TEXT,
  reading TEXT,
  alt_forms TEXT[],
  alt_readings TEXT[],
  jlpt_level TEXT,
  is_common BOOLEAN,
  freq_rank INTEGER,
  senses JSONB,
  examples JSONB,
  kanji_breakdown JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q TEXT := btrim(COALESCE(query_text, ''));
  v_lvl TEXT := COALESCE(NULLIF(btrim(jlpt_filter), ''), 'All');
  v_limit INTEGER := LEAST(GREATEST(COALESCE(limit_num, 24), 1), 24);
  v_offset INTEGER := GREATEST(COALESCE(offset_num, 0), 0);
BEGIN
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
        WHEN e.headword ILIKE (v_q || '%') OR e.reading ILIKE (v_q || '%') THEN 1
        WHEN e.headword ILIKE ('%' || v_q || '%') OR e.reading ILIKE ('%' || v_q || '%') THEN 2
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
        OR e.headword ILIKE ('%' || v_q || '%')
        OR e.reading ILIKE ('%' || v_q || '%')
        OR EXISTS (
          SELECT 1
          FROM public.dictionary_senses s
          WHERE s.entry_id = e.id
            AND EXISTS (
              SELECT 1 FROM unnest(s.glosses) AS g WHERE g ILIKE ('%' || v_q || '%')
            )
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
$$;

REVOKE ALL ON FUNCTION public.search_dictionary_v2(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_dictionary_v2(TEXT, TEXT, INTEGER, INTEGER) TO service_role;
