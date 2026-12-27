-- One account-scoped read-state store for every chat conversation type.
CREATE TABLE IF NOT EXISTS public.chat_conversation_read_states (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_type text NOT NULL CHECK (conversation_type IN ('single','group')),
  conversation_id uuid NOT NULL,
  last_read_at bigint NOT NULL DEFAULT 0 CHECK (last_read_at >= 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, conversation_type, conversation_id)
);

-- Synthetic/current-state replay may already contain an older partial version
-- of this table. CREATE TABLE IF NOT EXISTS does not repair its columns, so
-- explicitly ensure the canonical millisecond watermark exists.
ALTER TABLE public.chat_conversation_read_states
  ADD COLUMN IF NOT EXISTS last_read_at bigint NOT NULL DEFAULT 0;
ALTER TABLE public.chat_conversation_read_states
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

ALTER TABLE public.chat_conversation_read_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chat_conversation_read_states FROM PUBLIC, anon, authenticated;

-- Backfill the existing single-chat watermarks before switching its RPC.
INSERT INTO public.chat_conversation_read_states
  (user_id, conversation_type, conversation_id, last_read_at)
SELECT s.user_id, 'single', s.id, (s.session_data->>'lastReadAt')::bigint
FROM public.chat_sessions AS s
WHERE s.deleted_at IS NULL
  AND COALESCE(s.session_data->>'lastReadAt','') ~ '^[0-9]+$'
  AND (s.session_data->>'lastReadAt')::bigint > 0
ON CONFLICT (user_id, conversation_type, conversation_id)
DO UPDATE SET last_read_at = GREATEST(
  public.chat_conversation_read_states.last_read_at,
  EXCLUDED.last_read_at
), updated_at = clock_timestamp();

CREATE OR REPLACE FUNCTION public.mark_chat_conversation_read(
  p_conversation_type text,
  p_conversation_id uuid,
  p_read_at bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_read_at bigint;
BEGIN
  IF v_user_id IS NULL
    OR p_conversation_type IS NULL
    OR p_conversation_type NOT IN ('single','group')
    OR p_conversation_id IS NULL
    OR p_read_at IS NULL
    OR p_read_at < 0
  THEN
    RAISE EXCEPTION 'invalid_chat_conversation_read_watermark'
      USING ERRCODE = '22023';
  END IF;

  IF p_conversation_type = 'single' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.chat_sessions AS s
      WHERE s.id = p_conversation_id
        AND s.user_id = v_user_id
        AND s.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'chat_conversation_not_found' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.chat_groups AS g
      WHERE g.id = p_conversation_id
        AND g.owner_id = v_user_id
        AND g.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'chat_conversation_not_found' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Keep the millisecond watermark supplied by the client. Single-chat
  -- message timestamps are client-generated; clamping to DB time would make
  -- a fast client clock leave its just-read assistant reply marked unread.
  -- Group callers include the newest server-created message timestamp so a
  -- slow client clock cannot move the watermark behind the group transcript.
  v_read_at := p_read_at;

  INSERT INTO public.chat_conversation_read_states AS current_state
    (user_id, conversation_type, conversation_id, last_read_at)
  VALUES (v_user_id, p_conversation_type, p_conversation_id, v_read_at)
  ON CONFLICT (user_id, conversation_type, conversation_id)
  DO UPDATE SET
    last_read_at = GREATEST(current_state.last_read_at, EXCLUDED.last_read_at),
    updated_at = CASE
      WHEN EXCLUDED.last_read_at > current_state.last_read_at THEN clock_timestamp()
      ELSE current_state.updated_at
    END
  RETURNING last_read_at INTO v_read_at;

  -- Keep the old JSON field mirrored for older clients and existing list paging.
  IF p_conversation_type = 'single' THEN
    UPDATE public.chat_sessions AS s
    SET session_data = jsonb_set(
      COALESCE(s.session_data, '{}'::jsonb),
      '{lastReadAt}',
      to_jsonb(GREATEST(
        CASE
          WHEN COALESCE(s.session_data->>'lastReadAt','') ~ '^[0-9]+$'
            THEN (s.session_data->>'lastReadAt')::bigint
          ELSE 0
        END,
        v_read_at
      )),
      true
    )
    WHERE s.id = p_conversation_id
      AND s.user_id = v_user_id
      AND s.deleted_at IS NULL;
  END IF;

  RETURN v_read_at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_chat_conversation_read_states(
  p_conversation_type text,
  p_conversation_ids uuid[]
)
RETURNS TABLE (conversation_id uuid, last_read_at bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
BEGIN
  IF v_user_id IS NULL
    OR p_conversation_type IS NULL
    OR p_conversation_type NOT IN ('single','group')
    OR p_conversation_ids IS NULL
    OR cardinality(p_conversation_ids) NOT BETWEEN 1 AND 100
  THEN
    RAISE EXCEPTION 'invalid_chat_conversation_read_state_query'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT r.conversation_id, r.last_read_at
  FROM public.chat_conversation_read_states AS r
  WHERE r.user_id = v_user_id
    AND r.conversation_type = p_conversation_type
    AND r.conversation_id = ANY(p_conversation_ids)
    AND (
      (p_conversation_type = 'single' AND EXISTS (
        SELECT 1 FROM public.chat_sessions AS s
        WHERE s.id = r.conversation_id
          AND s.user_id = v_user_id
          AND s.deleted_at IS NULL
      ))
      OR
      (p_conversation_type = 'group' AND EXISTS (
        SELECT 1 FROM public.chat_groups AS g
        WHERE g.id = r.conversation_id
          AND g.owner_id = v_user_id
          AND g.deleted_at IS NULL
      ))
    );
END;
$function$;

-- Keep the old single-chat RPC as a compatibility shim; all writes use the
-- same type-aware function and the same account-scoped read-state table.
CREATE OR REPLACE FUNCTION public.mark_chat_session_read(
  p_session_id uuid,
  p_read_at bigint
)
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT public.mark_chat_conversation_read('single', p_session_id, p_read_at);
$function$;

REVOKE ALL ON FUNCTION public.mark_chat_conversation_read(text, uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_conversation_read(text, uuid, bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.get_my_chat_conversation_read_states(text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_chat_conversation_read_states(text, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.mark_chat_session_read(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_session_read(uuid, bigint) TO authenticated;
