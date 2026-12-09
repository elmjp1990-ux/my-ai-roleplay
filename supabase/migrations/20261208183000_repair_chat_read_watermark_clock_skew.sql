-- Repair read watermarks that older clients advanced with Date.now().
-- A read watermark is bounded by the newest assistant message, never by device wall-clock time.

UPDATE public.chat_conversation_read_states AS r
SET last_read_at=0, updated_at=clock_timestamp()
WHERE r.conversation_type='single'
  AND r.last_read_at > COALESCE((
    SELECT CASE
      WHEN COALESCE(s.session_data->>'lastAssistantMessageAt','') ~ '^[0-9]+$'
        THEN (s.session_data->>'lastAssistantMessageAt')::bigint
      ELSE 0
    END
    FROM public.chat_sessions AS s
    WHERE s.id=r.conversation_id AND s.user_id=r.user_id AND s.deleted_at IS NULL
  ),0);

UPDATE public.chat_conversation_read_states AS r
SET last_read_at=0, updated_at=clock_timestamp()
WHERE r.conversation_type='group'
  AND r.last_read_at > COALESCE((
    SELECT floor(extract(epoch FROM max(m.created_at))*1000)::bigint
    FROM public.chat_group_messages AS m
    WHERE m.group_id=r.conversation_id
      AND m.speaker_type='character'
      AND m.deleted_at IS NULL
  ),0);

UPDATE public.chat_sessions AS s
SET session_data=jsonb_set(
  COALESCE(s.session_data,'{}'::jsonb),
  '{lastReadAt}',
  to_jsonb(0::bigint),
  true
)
WHERE s.deleted_at IS NULL
  AND COALESCE(s.session_data->>'lastReadAt','') ~ '^[0-9]+$'
  AND (s.session_data->>'lastReadAt')::bigint > CASE
    WHEN COALESCE(s.session_data->>'lastAssistantMessageAt','') ~ '^[0-9]+$'
      THEN (s.session_data->>'lastAssistantMessageAt')::bigint
    ELSE 0
  END;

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
    SELECT CASE
      WHEN COALESCE(s.session_data->>'lastAssistantMessageAt','') ~ '^[0-9]+$'
        THEN (s.session_data->>'lastAssistantMessageAt')::bigint
      ELSE 0
    END
    INTO v_latest_assistant_at
    FROM public.chat_sessions AS s
    WHERE s.id=p_conversation_id
      AND s.user_id=v_user_id
      AND s.deleted_at IS NULL;
    IF NOT FOUND THEN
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

  -- Even legacy clients that send Date.now() can only mark messages that exist as read.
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
      COALESCE(s.session_data,'{}'::jsonb),
      '{lastReadAt}',
      to_jsonb(v_read_at),
      true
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
  'Marks only through the newest assistant message timestamp; device wall-clock time cannot hide future replies.';
