-- Allow 'expired' status in quiz_sessions_status_check so start_quiz_session
-- can expire stale (> 2 hours) active sessions without violating the CHECK constraint.

ALTER TABLE public.quiz_sessions
  DROP CONSTRAINT IF EXISTS quiz_sessions_status_check;

ALTER TABLE public.quiz_sessions
  ADD CONSTRAINT quiz_sessions_status_check
  CHECK (status = ANY (ARRAY['active'::text, 'completed'::text, 'expired'::text]));
