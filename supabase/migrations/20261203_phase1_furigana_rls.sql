-- Phase 1 [CRIT-01]: Lock down public.furigana_cache to read-only for anon/authenticated.
-- Writes must go through server-side service_role only.

DROP POLICY IF EXISTS "Allow public all access" ON public.furigana_cache;
