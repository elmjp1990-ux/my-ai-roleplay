-- Preserve Story Phone snapshots when a turn omits optional phone metadata.
-- The previous implementation treated [] as an author deleting all configured fields.
CREATE OR REPLACE FUNCTION public.apply_story_turn_evaluation(p_turn_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_eval public.story_turn_evaluations%ROWTYPE;
  v_charge public.chat_turn_charges%ROWTYPE;
  v_state public.story_relationship_states%ROWTYPE;
  v_affinity integer;
  v_item jsonb;
  v_index integer := 0;
  v_event_type text;
  v_title text;
  v_body text;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_eval FROM public.story_turn_evaluations
  WHERE turn_id = p_turn_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_queued');
  END IF;
  IF v_eval.status = 'applied' THEN
    SELECT affinity INTO v_affinity FROM public.story_relationship_states
    WHERE session_id = v_eval.session_id;
    RETURN jsonb_build_object('status', 'applied', 'idempotent', true, 'affinity', v_affinity);
  END IF;

  SELECT * INTO v_charge FROM public.chat_turn_charges
  WHERE turn_id = p_turn_id FOR KEY SHARE;
  IF NOT FOUND OR v_charge.status <> 'settled' THEN
    RETURN jsonb_build_object('status', 'waiting_for_settlement');
  END IF;

  SELECT * INTO v_state FROM public.story_relationship_states
  WHERE session_id = v_eval.session_id AND user_id = v_eval.user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'story_relationship_state_missing' USING ERRCODE = '23503';
  END IF;

  v_affinity := GREATEST(-100, LEAST(100, v_state.affinity + v_eval.affinity_delta));
  UPDATE public.story_relationship_states
  SET affinity = v_affinity,
      relationship_stage = CASE WHEN v_eval.affinity_delta = 0 THEN v_state.relationship_stage ELSE public.story_relationship_stage_for_affinity(v_affinity) END,
      turn_count_since_summary = mod(turn_count_since_summary + 1, 5),
      updated_at = clock_timestamp()
  WHERE session_id = v_eval.session_id;

  -- An omitted phone_events array means the model supplied no phone metadata
  -- this turn. Preserve every saved snapshot. Only a non-empty array can prove
  -- that the author removed trailing configured fields.
  IF jsonb_array_length(v_eval.phone_events) > 0 THEN
    DELETE FROM public.story_phone_states
    WHERE session_id = v_eval.session_id
      AND field_index >= jsonb_array_length(v_eval.phone_events);
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_eval.phone_events)
  LOOP
    v_event_type := COALESCE(v_item->>'event_type', '');
    v_title := COALESCE(v_item->>'title', '');
    v_body := COALESCE(v_item->>'body', '');
    IF jsonb_typeof(v_item) <> 'object'
       OR v_event_type NOT IN ('message', 'social_post', 'missed_call', 'voice_message', 'notification')
       OR char_length(v_title) NOT BETWEEN 1 AND 80
       OR char_length(v_body) NOT BETWEEN 1 AND 600 THEN
      RAISE EXCEPTION 'invalid_story_phone_event' USING ERRCODE = '22023';
    END IF;

    IF v_event_type = 'notification' THEN
      -- Author-configured status fields are snapshots: one current row per field.
      INSERT INTO public.story_phone_states (
        session_id, user_id, character_id, field_index, title, body, source_turn_id, updated_at
      ) VALUES (
        v_eval.session_id, v_eval.user_id, v_eval.character_id, v_index,
        v_title, v_body, p_turn_id, clock_timestamp()
      )
      ON CONFLICT (session_id, field_index) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        character_id = EXCLUDED.character_id,
        title = EXCLUDED.title,
        body = EXCLUDED.body,
        source_turn_id = EXCLUDED.source_turn_id,
        updated_at = EXCLUDED.updated_at
      WHERE public.story_phone_states.title IS DISTINCT FROM EXCLUDED.title
         OR public.story_phone_states.body IS DISTINCT FROM EXCLUDED.body;
    ELSE
      -- This configured field is event-only in this turn; remove its old snapshot.
      DELETE FROM public.story_phone_states
      WHERE session_id = v_eval.session_id AND field_index = v_index;
      -- Genuine new communication/activity remains in the append-only event log.
      INSERT INTO public.story_phone_events (
        session_id, user_id, character_id, turn_id, event_index,
        event_type, title, body
      ) VALUES (
        v_eval.session_id, v_eval.user_id, v_eval.character_id, p_turn_id, v_index,
        v_event_type, v_title, v_body
      ) ON CONFLICT (turn_id, event_index) DO NOTHING;
    END IF;
    v_index := v_index + 1;
  END LOOP;

  UPDATE public.story_turn_evaluations
  SET status = 'applied', applied_at = clock_timestamp()
  WHERE turn_id = p_turn_id;

  RETURN jsonb_build_object('status', 'applied', 'idempotent', false, 'affinity', v_affinity);
END;
$$;
REVOKE ALL ON FUNCTION public.apply_story_turn_evaluation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_story_turn_evaluation(uuid) TO service_role;


-- Restore the latest meaningful snapshots from the durable per-turn evaluation
-- ledger when an earlier empty-array turn erased the materialized phone state.
WITH latest_meaningful AS (
  SELECT DISTINCT ON (e.session_id, (item.ordinality - 1))
    e.session_id,
    e.user_id,
    e.character_id,
    (item.ordinality - 1)::smallint AS field_index,
    left(btrim(item.value->>'title'), 80) AS title,
    left(btrim(item.value->>'body'), 600) AS body,
    e.turn_id AS source_turn_id,
    e.created_at AS updated_at
  FROM public.story_turn_evaluations e
  CROSS JOIN LATERAL jsonb_array_elements(e.phone_events) WITH ORDINALITY AS item(value, ordinality)
  WHERE e.status = 'applied'
    AND item.value->>'event_type' = 'notification'
    AND char_length(btrim(COALESCE(item.value->>'title', ''))) BETWEEN 1 AND 80
    AND char_length(btrim(COALESCE(item.value->>'body', ''))) BETWEEN 1 AND 600
    AND btrim(item.value->>'body') NOT IN (
      '目前沒有足夠資訊',
      '目前沒有新的手機訊息',
      '目前沒有待辦事項',
      '目前尚未有更新',
      '目前沒有更新',
      '尚無更新'
    )
  ORDER BY e.session_id, (item.ordinality - 1), e.created_at DESC, e.turn_id DESC
)
INSERT INTO public.story_phone_states (
  session_id, user_id, character_id, field_index, title, body, source_turn_id, updated_at
)
SELECT session_id, user_id, character_id, field_index, title, body, source_turn_id, updated_at
FROM latest_meaningful
ON CONFLICT (session_id, field_index) DO UPDATE SET
  user_id = EXCLUDED.user_id,
  character_id = EXCLUDED.character_id,
  title = EXCLUDED.title,
  body = EXCLUDED.body,
  source_turn_id = EXCLUDED.source_turn_id,
  updated_at = EXCLUDED.updated_at
WHERE public.story_phone_states.updated_at <= EXCLUDED.updated_at
   OR public.story_phone_states.body IN (
     '目前沒有足夠資訊',
     '目前沒有新的手機訊息',
     '目前沒有待辦事項',
     '目前尚未有更新',
     '目前沒有更新',
     '尚無更新'
   );
