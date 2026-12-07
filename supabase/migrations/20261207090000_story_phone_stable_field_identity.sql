-- Stable author-defined Story Phone field identity across renames and reorderings.
ALTER TABLE public.story_phone_states ADD COLUMN IF NOT EXISTS field_id text;
UPDATE public.story_phone_states
SET field_id = 'legacy-' || field_index::text
WHERE field_id IS NULL;
ALTER TABLE public.story_phone_states ALTER COLUMN field_id SET DEFAULT NULL;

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
  v_field_id text;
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
    v_field_id := NULLIF(v_item->>'field_id', '');
    IF jsonb_typeof(v_item) <> 'object'
       OR v_event_type NOT IN ('message', 'social_post', 'missed_call', 'voice_message', 'notification')
       OR char_length(v_title) NOT BETWEEN 1 AND 80
       OR char_length(v_body) NOT BETWEEN 1 AND 600 THEN
      RAISE EXCEPTION 'invalid_story_phone_event' USING ERRCODE = '22023';
    END IF;

    IF v_event_type = 'notification' THEN
      -- Author-configured status fields are snapshots: one current row per field.
      INSERT INTO public.story_phone_states (
        session_id, user_id, character_id, field_index, field_id, title, body, source_turn_id, updated_at
      ) VALUES (
        v_eval.session_id, v_eval.user_id, v_eval.character_id, v_index,
        COALESCE(v_field_id, 'legacy-' || v_index::text), v_title, v_body, p_turn_id, clock_timestamp()
      )
      ON CONFLICT (session_id, field_index) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        character_id = EXCLUDED.character_id,
        field_id = EXCLUDED.field_id,
        title = EXCLUDED.title,
        body = EXCLUDED.body,
        source_turn_id = EXCLUDED.source_turn_id,
        updated_at = EXCLUDED.updated_at
      WHERE public.story_phone_states.field_id IS DISTINCT FROM EXCLUDED.field_id
         OR public.story_phone_states.title IS DISTINCT FROM EXCLUDED.title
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

DROP FUNCTION IF EXISTS public.get_story_phone_state(uuid);
CREATE FUNCTION public.get_story_phone_state(p_session_id uuid)
RETURNS TABLE (field_index smallint, field_id text, title text, body text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.field_index, p.field_id, p.title, p.body, p.updated_at
  FROM public.story_phone_states p
  JOIN public.chat_sessions s ON s.id = p.session_id
  WHERE p.session_id = p_session_id
    AND s.user_id = (SELECT auth.uid())
    AND s.chat_mode = 'story'
    AND s.deleted_at IS NULL
  ORDER BY p.field_index ASC;
$$;
REVOKE ALL ON FUNCTION public.get_story_phone_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_story_phone_state(uuid) TO authenticated;

