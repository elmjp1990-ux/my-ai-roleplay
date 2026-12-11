-- Enforce the database-backed adult check for Story chat creation.
-- This function is used both by story-session and the restrictive INSERT
-- policy on chat_sessions, so the check must live at this database boundary.

CREATE OR REPLACE FUNCTION public.character_can_start_chat(p_character_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.characters c
    WHERE c.id = p_character_id
      AND c.deleted_at IS NULL
      AND (
        c.author_id = (SELECT auth.uid())
        OR (c.visibility = 'public' AND c.review_status = 'approved')
      )
      AND (
        c.is_nsfw IS NOT TRUE
        OR (
          (SELECT auth.uid()) IS NOT NULL
          AND private.current_user_is_adult()
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.character_can_start_chat(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.character_can_start_chat(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.character_can_start_chat(uuid) TO authenticated;
