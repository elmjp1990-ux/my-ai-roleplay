-- Persist all three group suggestions in the same transaction as speech and phone state.
-- This removes the previous post-commit best-effort write that could lose suggestions on reload.
DROP FUNCTION IF EXISTS public.complete_group_chat_turn(uuid, uuid, jsonb, jsonb);
CREATE OR REPLACE FUNCTION public.complete_group_chat_turn(
  p_user_id uuid,
  p_turn_id uuid,
  p_speeches jsonb,
  p_phone_updates jsonb,
  p_suggested_replies jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_turn public.chat_group_turns%rowtype;
  v_charge public.chat_group_turn_charges%rowtype;
  v_group_id uuid;
  v_group_deleted_at timestamptz;
  v_speech jsonb;
  v_character_id uuid;
  v_content text;
  v_scene_id uuid;
  v_snapshot jsonb;
  v_sequence integer := 0;
  v_count integer := 0;
  v_phone_update jsonb;
  v_phone_notice jsonb;
  v_phone_character_id uuid;
  v_phone_notifications jsonb;
  v_phone_count integer := 0;
  v_suggestion text;
BEGIN
  -- Lock the parent first, matching reserve/delete lock order. If deletion won
  -- the race while the provider was generating, reject persistence so the
  -- caller can refund the still-reserved charge.
  SELECT t.group_id INTO v_group_id
  FROM public.chat_group_turns t
  WHERE t.id = p_turn_id AND t.user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'group_turn_not_found'; END IF;

  SELECT g.deleted_at INTO v_group_deleted_at
  FROM public.chat_groups g
  WHERE g.id = v_group_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'group_not_found'; END IF;
  IF v_group_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'group_deleted_during_generation';
  END IF;

  SELECT t.* INTO v_turn
  FROM public.chat_group_turns t
  WHERE t.id = p_turn_id AND t.user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'group_turn_not_found'; END IF;

  SELECT c.* INTO v_charge
  FROM public.chat_group_turn_charges c
  WHERE c.group_turn_id = p_turn_id
  FOR UPDATE;
  IF NOT FOUND OR v_charge.user_id <> p_user_id THEN
    RAISE EXCEPTION 'group_turn_charge_not_found';
  END IF;
  IF v_turn.status = 'completed' AND v_charge.status = 'settled' THEN RETURN 'completed'; END IF;
  IF v_turn.status <> 'processing' OR v_charge.status <> 'reserved' THEN
    RAISE EXCEPTION 'group_turn_not_completable';
  END IF;
  -- The deadline is checked after acquiring the same parent/turn/charge locks
  -- used by the watchdog. clock_timestamp() is intentional: now() is fixed at
  -- transaction start and could incorrectly accept a request after lock wait.
  IF v_turn.processing_started_at IS NULL
    OR clock_timestamp() >= v_turn.processing_started_at + interval '55 seconds' THEN
    RAISE EXCEPTION 'group_turn_deadline_exceeded';
  END IF;
  IF jsonb_typeof(p_suggested_replies) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_group_suggested_replies' USING ERRCODE = '22023';
  END IF;
  -- Suggestions are optional UI metadata, not part of the billable speech.
  -- Accept zero to three valid choices so missing suggestions can never roll
  -- back otherwise usable speech, phone state, and wallet settlement.
  IF jsonb_array_length(p_suggested_replies) > 3 THEN
    RAISE EXCEPTION 'invalid_group_suggested_replies' USING ERRCODE = '22023';
  END IF;
  FOR v_suggestion IN
    SELECT CASE WHEN jsonb_typeof(item.value) = 'string' THEN item.value #>> '{}' ELSE NULL END
    FROM jsonb_array_elements(p_suggested_replies) AS item(value)
  LOOP
    IF v_suggestion IS NULL OR char_length(btrim(v_suggestion)) NOT BETWEEN 30 AND 90 THEN
      RAISE EXCEPTION 'invalid_group_suggested_reply' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (
    SELECT count(DISTINCT lower(btrim(item.value #>> '{}')))
    FROM jsonb_array_elements(p_suggested_replies) AS item(value)
  ) <> jsonb_array_length(p_suggested_replies) THEN
    RAISE EXCEPTION 'duplicate_group_suggested_replies' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_speeches) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_speeches) NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'invalid_group_speeches' USING ERRCODE = '22023';
  END IF;

  FOR v_speech IN SELECT value FROM jsonb_array_elements(p_speeches)
  LOOP
    IF jsonb_typeof(v_speech) IS DISTINCT FROM 'object'
      OR jsonb_typeof(v_speech->'speaker_id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(v_speech->'content') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'invalid_group_speech' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_character_id := (v_speech->>'speaker_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_group_speaker_id' USING ERRCODE = '22023';
    END;
    v_content := btrim(v_speech->>'content');
    IF char_length(v_content) NOT BETWEEN 1 AND 20000 THEN
      RAISE EXCEPTION 'invalid_group_speech_content' USING ERRCODE = '22023';
    END IF;

    SELECT m.scene_id, m.character_snapshot INTO v_scene_id, v_snapshot
    FROM public.chat_group_members m
    WHERE m.group_id = v_turn.group_id
      AND COALESCE(m.character_id, NULLIF(m.character_snapshot->>'id', '')::uuid) = v_character_id
    FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'group_speaker_not_member' USING ERRCODE = '22023'; END IF;

    v_sequence := v_sequence + 1;
    INSERT INTO public.chat_group_messages(
      group_id, scene_id, turn_id, sequence_no, speaker_type, character_id,
      content, speaker_snapshot
    ) VALUES (
      v_turn.group_id, v_scene_id, p_turn_id, v_sequence, 'character',
      v_character_id, v_content,
      jsonb_build_object('id', COALESCE(v_snapshot->>'id', v_character_id::text),
                         'name', COALESCE(v_snapshot->>'name', '角色'))
    );
    v_count := v_count + 1;
  END LOOP;

  -- Persist each member's phone state in the same transaction as the
  -- assistant messages and wallet settlement. A partial phone update is invalid.
  IF jsonb_typeof(p_phone_updates) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_group_phone_updates' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_phone_updates) <> (
    SELECT count(*) FROM public.chat_group_members m WHERE m.group_id = v_turn.group_id
  ) THEN
    RAISE EXCEPTION 'incomplete_group_phone_updates' USING ERRCODE = '22023';
  END IF;

  IF (SELECT count(DISTINCT value->>'character_id') FROM jsonb_array_elements(p_phone_updates)) <> jsonb_array_length(p_phone_updates) THEN
    RAISE EXCEPTION 'duplicate_group_phone_character' USING ERRCODE = '22023';
  END IF;

  FOR v_phone_update IN SELECT value FROM jsonb_array_elements(p_phone_updates)
  LOOP
    IF jsonb_typeof(v_phone_update) IS DISTINCT FROM 'object'
      OR jsonb_typeof(v_phone_update->'character_id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(v_phone_update->'notifications') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'invalid_group_phone_update' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(v_phone_update->'notifications') > 8 THEN
      RAISE EXCEPTION 'too_many_group_phone_notifications' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_phone_character_id := (v_phone_update->>'character_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_group_phone_character_id' USING ERRCODE = '22023';
    END;
    v_phone_notifications := v_phone_update->'notifications';
    FOR v_phone_notice IN SELECT value FROM jsonb_array_elements(v_phone_notifications)
    LOOP
      IF jsonb_typeof(v_phone_notice) IS DISTINCT FROM 'object'
        OR char_length(btrim(COALESCE(v_phone_notice->>'title', ''))) NOT BETWEEN 1 AND 80
        OR char_length(btrim(COALESCE(v_phone_notice->>'body', ''))) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'invalid_group_phone_notification' USING ERRCODE = '22023';
      END IF;
    END LOOP;

    UPDATE public.chat_group_members
    SET phone_notifications = v_phone_notifications
    WHERE group_id = v_turn.group_id
      AND COALESCE(character_id, NULLIF(character_snapshot->>'id', '')::uuid) = v_phone_character_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'group_phone_character_not_member' USING ERRCODE = '22023'; END IF;
    v_phone_count := v_phone_count + 1;
  END LOOP;
  IF v_phone_count <> (SELECT count(*) FROM public.chat_group_members m WHERE m.group_id = v_turn.group_id) THEN
    RAISE EXCEPTION 'incomplete_group_phone_updates' USING ERRCODE = '22023';
  END IF;

  UPDATE public.chat_group_turn_charges
  SET status = 'settled'
  WHERE group_turn_id = p_turn_id AND status = 'reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'group_charge_settlement_conflict'; END IF;

  UPDATE public.chat_group_turns
  SET status = 'completed', completed_at = now(), failure_code = NULL,
      suggested_replies = p_suggested_replies
  WHERE id = p_turn_id AND status = 'processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'group_turn_completion_conflict'; END IF;

  UPDATE public.chat_groups SET updated_at = now() WHERE id = v_turn.group_id;
  RETURN 'completed';
END;
$function$;

-- A per-turn expiration primitive shared by the request-retry path and watchdog.
-- All paths lock parent group -> turn -> charge -> wallet, then re-check the
-- deadline while holding those locks. Exactly one of completion/refund can win.

REVOKE ALL ON FUNCTION public.complete_group_chat_turn(uuid, uuid, jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_group_chat_turn(uuid, uuid, jsonb, jsonb, jsonb) TO service_role;

-- Keep the previous RPC signature callable during a rolling Edge Function
-- deployment. Older group-chat-turn versions do not send suggestions, but
-- must still be able to persist speech and settle the turn safely.
CREATE OR REPLACE FUNCTION public.complete_group_chat_turn(
  p_user_id uuid,
  p_turn_id uuid,
  p_speeches jsonb,
  p_phone_updates jsonb
)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $compat$
  SELECT public.complete_group_chat_turn(
    p_user_id, p_turn_id, p_speeches, p_phone_updates, '[]'::jsonb
  );
$compat$;

REVOKE ALL ON FUNCTION public.complete_group_chat_turn(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_group_chat_turn(uuid, uuid, jsonb, jsonb) TO service_role;
