-- Use persisted assistant messages as the source of truth for single-chat read watermarks.
-- session_data.lastAssistantMessageAt is a cache and may be NULL/stale; it must never
-- clamp a valid read timestamp back to zero.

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
  v_latest_assistant_at bigint := 0;
  v_read_at bigint := 0;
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

  IF p_conversation_type='single' THEN
    SELECT COALESCE(floor(extract(epoch FROM max(m.created_at))*1000)::bigint,0)
    INTO v_latest_assistant_at
    FROM public.chat_messages AS m
    JOIN public.chat_sessions AS s
      ON s.id=m.session_id
     AND s.user_id=v_user_id
     AND s.deleted_at IS NULL
    WHERE m.session_id=p_conversation_id
      AND m.role='assistant'
      AND m.deleted_at IS NULL;

    IF NOT EXISTS (
      SELECT 1 FROM public.chat_sessions AS s
      WHERE s.id=p_conversation_id
        AND s.user_id=v_user_id
        AND s.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'chat_conversation_not_found' USING ERRCODE='42501';
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.chat_groups AS g
      WHERE g.id=p_conversation_id
        AND g.owner_id=v_user_id
        AND g.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'chat_conversation_not_found' USING ERRCODE='42501';
    END IF;
    SELECT COALESCE(floor(extract(epoch FROM max(m.created_at))*1000)::bigint,0)
    INTO v_latest_assistant_at
    FROM public.chat_group_messages AS m
    WHERE m.group_id=p_conversation_id
      AND m.speaker_type='character'
      AND m.deleted_at IS NULL;
  END IF;

  -- Only messages that actually exist can be marked as read.
  v_read_at := LEAST(p_read_at,COALESCE(v_latest_assistant_at,0));

  INSERT INTO public.chat_conversation_read_states AS current_state
    (user_id,conversation_type,conversation_id,last_read_at)
  VALUES (v_user_id,p_conversation_type,p_conversation_id,v_read_at)
  ON CONFLICT (user_id,conversation_type,conversation_id)
  DO UPDATE SET
    last_read_at=CASE
      WHEN current_state.last_read_at>COALESCE(v_latest_assistant_at,0)
        THEN EXCLUDED.last_read_at
      ELSE GREATEST(current_state.last_read_at,EXCLUDED.last_read_at)
    END,
    updated_at=CASE
      WHEN current_state.last_read_at>COALESCE(v_latest_assistant_at,0)
        OR EXCLUDED.last_read_at>current_state.last_read_at
        THEN clock_timestamp()
      ELSE current_state.updated_at
    END
  RETURNING last_read_at INTO v_read_at;

  IF p_conversation_type='single' THEN
    UPDATE public.chat_sessions AS s
    SET session_data=jsonb_set(
      jsonb_set(COALESCE(s.session_data,'{}'::jsonb),
        '{lastAssistantMessageAt}',to_jsonb(COALESCE(v_latest_assistant_at,0)),true),
      '{lastReadAt}',to_jsonb(v_read_at),true
    )
    WHERE s.id=p_conversation_id
      AND s.user_id=v_user_id
      AND s.deleted_at IS NULL;
  END IF;

  RETURN v_read_at;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_chat_conversation_read(text,uuid,bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_conversation_read(text,uuid,bigint) TO authenticated;

COMMENT ON FUNCTION public.mark_chat_conversation_read(text,uuid,bigint) IS
  'Marks only through the newest persisted assistant message timestamp; cached session metadata and device wall-clock time cannot hide or resurrect replies.';
