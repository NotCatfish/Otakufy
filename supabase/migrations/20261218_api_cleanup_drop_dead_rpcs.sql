-- Drop obsolete RPCs replaced by Email-First auth & auto-claimed daily quests
DROP FUNCTION IF EXISTS public.remove_user_password();
DROP FUNCTION IF EXISTS public.claim_quest_reward(uuid);
