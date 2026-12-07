-- Phase 1 Security Remediation (Round 6): CRIT-01 Corpus Extraction Lockdown
-- Revoke unauthenticated/direct client access to curriculum search RPCs and question tables
-- after SRS due-card hydration has been migrated to /api/v1/practice/srs-due.

REVOKE ALL ON FUNCTION public.search_kanji_cards(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_grammar_cards(text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_vocabulary_cards(text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.search_kanji_cards(text, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.search_grammar_cards(text, text, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.search_vocabulary_cards(text, text, text, integer, integer) TO service_role;

DROP POLICY IF EXISTS "Authenticated users can read comprehension_questions" ON public.comprehension_questions;
DROP POLICY IF EXISTS "Authenticated users can read grammar_questions" ON public.grammar_questions;
DROP POLICY IF EXISTS "Authenticated users can read kanji_data" ON public.kanji_data;
DROP POLICY IF EXISTS "Authenticated users can read vocabulary_questions" ON public.vocabulary_questions;

REVOKE ALL ON TABLE
  public.comprehension_questions,
  public.grammar_questions,
  public.kanji_data,
  public.vocabulary_questions
FROM PUBLIC, anon, authenticated;
