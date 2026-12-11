-- Archived Story rooms are historical records, not candidates for reopening.
-- A player who archives a conversation and starts again must receive a new
-- Story session built from the author's latest public character story opening.
CREATE OR REPLACE FUNCTION public.find_existing_story_chat_session(p_character_id uuid)
RETURNS TABLE (session_id uuid)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH candidates AS (
    SELECT s.id, s.updated_at
    FROM public.chat_sessions s
    WHERE s.user_id = (SELECT auth.uid())
      AND s.character_id = p_character_id
      AND s.deleted_at IS NULL
      AND COALESCE(s.status, 'active') <> 'archived'
      AND COALESCE(s.session_data ->> 'archived', 'false') <> 'true'
      AND s.chat_mode <> 'encounter'
      AND jsonb_typeof(s.session_data -> 'encounter') IS DISTINCT FROM 'object'
      AND COALESCE(s.session_data ->> 'encounterMode', '') <> 'true'
      AND NULLIF(pg_catalog.btrim(s.session_data ->> 'encounterPlace'), '') IS NULL
    ORDER BY s.updated_at DESC, s.id DESC
    LIMIT 10
  ),
  latest_user_message AS (
    SELECT
      c.id,
      c.updated_at,
      message.created_at AS last_user_message_at
    FROM candidates c
    LEFT JOIN LATERAL (
      SELECT cm.created_at
      FROM public.chat_messages cm
      WHERE cm.session_id = c.id
        AND cm.role = 'user'
        AND cm.deleted_at IS NULL
      ORDER BY cm.created_at DESC, cm.id DESC
      LIMIT 1
    ) message ON TRUE
  )
  SELECT id
  FROM latest_user_message
  ORDER BY last_user_message_at DESC NULLS LAST, updated_at DESC, id DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_existing_story_chat_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_existing_story_chat_session(uuid) TO authenticated;

COMMENT ON FUNCTION public.find_existing_story_chat_session(uuid) IS
  'Returns the most recently active, non-archived player Story session among the newest 10 eligible non-Encounter sessions for auth.uid(). Archived Story sessions remain historical and cannot shadow a newly started Story.';
