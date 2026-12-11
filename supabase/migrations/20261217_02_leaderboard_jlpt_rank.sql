-- Expose jlpt_rank in global_leaderboard view and get_leaderboard_state RPC
CREATE OR REPLACE VIEW public.global_leaderboard
WITH (security_invoker = true) AS
SELECT id, username, avatar_url, level, xp, streak, jlpt_rank
FROM public.profiles
WHERE privacy_setting = 'public'::text
ORDER BY xp DESC;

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
    SELECT id, username, avatar_url, level, xp, streak, jlpt_rank,
           RANK() OVER (ORDER BY xp DESC) AS rank
    FROM public.global_leaderboard
  )
  SELECT json_agg(row_to_json(ru)) INTO top_users
  FROM (SELECT * FROM ranked_users LIMIT 50) ru;

  WITH ranked_users AS (
    SELECT id, username, avatar_url, level, xp, streak, jlpt_rank,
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
