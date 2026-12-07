-- ============================================================================
-- Normalized 3NF Schema for Otakufy 50k Dictionary (JMdict + KANJIDIC2 + Tatoeba)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Core Headwords (top 50,000 by frequency + JLPT alignment)
CREATE TABLE IF NOT EXISTS public.dictionary_entries (
  id           BIGINT PRIMARY KEY,
  headword     TEXT NOT NULL,
  reading      TEXT NOT NULL,
  alt_forms    TEXT[] NOT NULL DEFAULT '{}',
  alt_readings TEXT[] NOT NULL DEFAULT '{}',
  jlpt_level   TEXT CHECK (jlpt_level IS NULL OR jlpt_level IN ('N5','N4','N3','N2','N1')),
  is_common    BOOLEAN NOT NULL DEFAULT FALSE,
  freq_rank    INTEGER NOT NULL CHECK (freq_rank > 0)
);

-- 2. Normalized Senses / Meanings (1:N)
CREATE TABLE IF NOT EXISTS public.dictionary_senses (
  id          BIGSERIAL PRIMARY KEY,
  entry_id    BIGINT NOT NULL REFERENCES public.dictionary_entries(id) ON DELETE CASCADE,
  sense_order SMALLINT NOT NULL CHECK (sense_order > 0),
  pos         TEXT[] NOT NULL DEFAULT '{}',
  glosses     TEXT[] NOT NULL,
  tags        TEXT[] NOT NULL DEFAULT '{}',
  UNIQUE (entry_id, sense_order)
);

-- 3. Normalized Example Sentences (1:N from Tatoeba, max 2 per entry)
CREATE TABLE IF NOT EXISTS public.dictionary_examples (
  id            BIGINT NOT NULL,
  entry_id      BIGINT NOT NULL REFERENCES public.dictionary_entries(id) ON DELETE CASCADE,
  example_order SMALLINT NOT NULL CHECK (example_order > 0),
  jp_text       TEXT NOT NULL,
  en_text       TEXT NOT NULL,
  PRIMARY KEY (entry_id, id)
);

-- 4. Kanji Reference (KANJIDIC2)
CREATE TABLE IF NOT EXISTS public.dictionary_kanji (
  kanji        CHAR(1) PRIMARY KEY,
  meanings     TEXT[] NOT NULL,
  on_readings  TEXT[] NOT NULL DEFAULT '{}',
  kun_readings TEXT[] NOT NULL DEFAULT '{}',
  jlpt_level   TEXT CHECK (jlpt_level IS NULL OR jlpt_level IN ('N5','N4','N3','N2','N1')),
  grade        SMALLINT,
  strokes      SMALLINT,
  freq_rank    INTEGER
);

-- Search & Ranking Indexes
CREATE INDEX IF NOT EXISTS dict_entries_headword_trgm_idx
  ON public.dictionary_entries USING GIN (headword gin_trgm_ops);
CREATE INDEX IF NOT EXISTS dict_entries_reading_trgm_idx
  ON public.dictionary_entries USING GIN (reading gin_trgm_ops);
CREATE INDEX IF NOT EXISTS dict_entries_freq_rank_idx
  ON public.dictionary_entries (freq_rank ASC);
CREATE INDEX IF NOT EXISTS dict_entries_jlpt_idx
  ON public.dictionary_entries (jlpt_level) WHERE jlpt_level IS NOT NULL;
CREATE INDEX IF NOT EXISTS dict_senses_entry_idx
  ON public.dictionary_senses (entry_id, sense_order);
CREATE INDEX IF NOT EXISTS dict_examples_entry_idx
  ON public.dictionary_examples (entry_id, example_order);

-- Security: Lock direct client table scraping; serve via rate-limited server route (service_role)
ALTER TABLE public.dictionary_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dictionary_senses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dictionary_examples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dictionary_kanji ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.dictionary_entries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.dictionary_senses FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.dictionary_examples FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.dictionary_kanji FROM PUBLIC, anon, authenticated;
