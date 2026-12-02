-- Persist a one-time AI-assisted initial relationship resolution without conflating it with affinity.
-- An empty/default "single" row is treated as unresolved until trusted context establishes the player's identity.

ALTER TABLE public.relationship_events
  DROP CONSTRAINT IF EXISTS relationship_events_event_type_check;
ALTER TABLE public.relationship_events
  ADD CONSTRAINT relationship_events_event_type_check
  CHECK (event_type IN (
    'initial_context','confession_accepted','engagement','marriage','divorce','breakup'
  ));

CREATE OR REPLACE FUNCTION public.initialize_relationship_status(
  p_session_id uuid,
  p_idempotency_key uuid,
  p_relationship_status text,
  p_evidence text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.chat_sessions%ROWTYPE;
  v_affinity integer;
  v_stage text;
  v_status text;
  v_scope_key text;
  v_shared boolean := false;
  v_existing public.relationship_events%ROWTYPE;
  v_turn_session_id uuid;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501';
  END IF;
  IF p_session_id IS NULL OR p_idempotency_key IS NULL OR p_relationship_status IS NULL
     OR p_relationship_status NOT IN ('single','dating','engaged','married','divorced')
     OR char_length(COALESCE(p_evidence,'')) < 6
     OR char_length(COALESCE(p_evidence,'')) > 500 THEN
    RAISE EXCEPTION 'invalid_relationship_initialization_input' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_session FROM public.chat_sessions
  WHERE id=p_session_id AND deleted_at IS NULL FOR KEY SHARE;
  IF NOT FOUND OR v_session.character_id IS NULL
     OR v_session.chat_mode NOT IN ('story','encounter') THEN
    RAISE EXCEPTION 'relationship_initialization_session_invalid' USING ERRCODE='23514';
  END IF;

  SELECT c.session_id INTO v_turn_session_id
  FROM public.chat_turn_charges c
  WHERE c.turn_id=p_idempotency_key AND c.user_id=v_session.user_id AND c.status='settled';
  IF NOT FOUND OR v_turn_session_id IS DISTINCT FROM p_session_id THEN
    RAISE EXCEPTION 'relationship_initialization_requires_settled_turn' USING ERRCODE='23514';
  END IF;

  SELECT * INTO v_existing FROM public.relationship_events
  WHERE idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.session_id IS DISTINCT FROM p_session_id
       OR v_existing.event_type IS DISTINCT FROM 'initial_context'
       OR v_existing.relationship_status_after IS DISTINCT FROM p_relationship_status THEN
      RAISE EXCEPTION 'relationship_initialization_idempotency_conflict' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object(
      'status','initialized','idempotent',true,
      'relationship_status',v_existing.relationship_status_after
    );
  END IF;

  v_scope_key := CASE
    WHEN v_session.chat_mode='encounter'
      OR COALESCE(v_session.session_data->>'affinityMode','independent')='shared'
    THEN 'shared'
    ELSE 'story:' || p_session_id::text
  END;

  -- Serialize first-time resolution across concurrent shared Story/Encounter sessions.
  PERFORM pg_advisory_xact_lock(
    hashtext(v_session.user_id::text || ':' || v_session.character_id::text || ':' || v_scope_key),
    hashtext('relationship-initialization')
  );

  IF v_session.chat_mode='story' THEN
    SELECT r.affinity,r.relationship_stage,r.relationship_status,
           COALESCE(s.session_data->>'affinityMode','independent')='shared'
      INTO v_affinity,v_stage,v_status,v_shared
    FROM public.story_relationship_states r
    JOIN public.chat_sessions s ON s.id=r.session_id
    WHERE r.session_id=p_session_id AND r.user_id=v_session.user_id
    FOR UPDATE OF r;
  ELSE
    INSERT INTO public.encounter_character_state(
      user_id,character_id,affinity,relationship_stage,relationship_status,
      first_met_at,last_interaction_at,updated_at
    ) VALUES (
      v_session.user_id,v_session.character_id,0,'first_meeting','single',
      clock_timestamp(),clock_timestamp(),clock_timestamp()
    ) ON CONFLICT(user_id,character_id) DO NOTHING;
    SELECT e.affinity,e.relationship_stage,e.relationship_status
      INTO v_affinity,v_stage,v_status
    FROM public.encounter_character_state e
    WHERE e.user_id=v_session.user_id AND e.character_id=v_session.character_id
    FOR UPDATE;
  END IF;

  IF v_affinity IS NULL OR v_status IS NULL THEN
    RAISE EXCEPTION 'relationship_state_missing' USING ERRCODE='23503';
  END IF;

  -- Only a never-resolved default single state can be initialized.
  -- Any previous milestone, including a breakup back to single, permanently closes this path.
  IF v_status <> 'single' OR EXISTS (
    SELECT 1 FROM public.relationship_events e
    WHERE e.user_id=v_session.user_id
      AND e.character_id=v_session.character_id
      AND e.relationship_scope_key=v_scope_key
  ) THEN
    RETURN jsonb_build_object(
      'status','already_resolved','idempotent',false,
      'relationship_status',v_status
    );
  END IF;

  v_stage := public.story_relationship_stage_for_affinity(v_affinity);
  INSERT INTO public.relationship_events(
    idempotency_key,session_id,user_id,character_id,chat_mode,relationship_scope_key,
    event_type,relationship_status_after,affinity_at_event,relationship_stage_at_event,event_note
  ) VALUES (
    p_idempotency_key,p_session_id,v_session.user_id,v_session.character_id,
    v_session.chat_mode,v_scope_key,'initial_context',p_relationship_status,
    v_affinity,v_stage,'初始關係依據已由伺服器核對。'
  );

  IF v_session.chat_mode='story' THEN
    UPDATE public.story_relationship_states
    SET relationship_status=p_relationship_status,updated_at=clock_timestamp()
    WHERE session_id=p_session_id AND user_id=v_session.user_id;
    IF v_shared THEN
      INSERT INTO public.encounter_character_state(
        user_id,character_id,affinity,relationship_stage,relationship_status,
        first_met_at,last_interaction_at,updated_at
      ) VALUES (
        v_session.user_id,v_session.character_id,v_affinity,v_stage,p_relationship_status,
        clock_timestamp(),clock_timestamp(),clock_timestamp()
      )
      ON CONFLICT(user_id,character_id) DO UPDATE SET
        relationship_status=EXCLUDED.relationship_status,updated_at=clock_timestamp();
      UPDATE public.story_relationship_states r
      SET relationship_status=p_relationship_status,updated_at=clock_timestamp()
      FROM public.chat_sessions s
      WHERE s.id=r.session_id AND s.user_id=v_session.user_id
        AND s.character_id=v_session.character_id AND s.chat_mode='story'
        AND s.deleted_at IS NULL
        AND COALESCE(s.session_data->>'affinityMode','independent')='shared';
    END IF;
  ELSE
    UPDATE public.encounter_character_state
    SET relationship_status=p_relationship_status,updated_at=clock_timestamp()
    WHERE user_id=v_session.user_id AND character_id=v_session.character_id;
    UPDATE public.story_relationship_states r
    SET relationship_status=p_relationship_status,updated_at=clock_timestamp()
    FROM public.chat_sessions s
    WHERE s.id=r.session_id AND s.user_id=v_session.user_id
      AND s.character_id=v_session.character_id AND s.chat_mode='story'
      AND s.deleted_at IS NULL
      AND COALESCE(s.session_data->>'affinityMode','independent')='shared';
  END IF;

  RETURN jsonb_build_object(
    'status','initialized','idempotent',false,
    'relationship_status',p_relationship_status,
    'affinity',v_affinity,'relationship_stage',v_stage
  );
END;
$$;

REVOKE ALL ON FUNCTION public.initialize_relationship_status(uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.initialize_relationship_status(uuid,uuid,text,text)
  TO service_role;

COMMENT ON FUNCTION public.initialize_relationship_status(uuid,uuid,text,text) IS
  'One-time initialization from exact player persona/identity evidence. Never overwrites a resolved relationship or changes affinity.';
