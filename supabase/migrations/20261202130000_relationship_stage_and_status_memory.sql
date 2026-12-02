-- POYOZZ relationship stage thresholds and persistent relationship status memory.
-- Additive migration: does not apply itself to any hosted Supabase project.

CREATE OR REPLACE FUNCTION public.story_relationship_stage_for_affinity(p_affinity integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_affinity <= -76 THEN 'hostile'
    WHEN p_affinity <= -46 THEN 'dislike'
    WHEN p_affinity <= -16 THEN 'wary'
    WHEN p_affinity < 15 THEN 'first_meeting'
    WHEN p_affinity < 40 THEN 'acquaintance'
    WHEN p_affinity < 65 THEN 'close'
    WHEN p_affinity < 85 THEN 'intimate'
    ELSE 'special'
  END;
$$;
REVOKE ALL ON FUNCTION public.story_relationship_stage_for_affinity(integer)
  FROM PUBLIC, anon, authenticated, service_role;

-- Store relationship status separately from affinity-derived stage.
ALTER TABLE public.encounter_character_state
  ADD COLUMN IF NOT EXISTS relationship_status text NOT NULL DEFAULT 'single';
ALTER TABLE public.encounter_character_state
  DROP CONSTRAINT IF EXISTS encounter_character_state_relationship_status_check;
ALTER TABLE public.encounter_character_state
  ADD CONSTRAINT encounter_character_state_relationship_status_check
  CHECK (relationship_status IN ('single','dating','engaged','married','divorced'));

ALTER TABLE public.story_relationship_states
  ADD COLUMN IF NOT EXISTS relationship_status text NOT NULL DEFAULT 'single';
ALTER TABLE public.story_relationship_states
  DROP CONSTRAINT IF EXISTS story_relationship_states_relationship_status_check;
ALTER TABLE public.story_relationship_states
  ADD CONSTRAINT story_relationship_states_relationship_status_check
  CHECK (relationship_status IN ('single','dating','engaged','married','divorced'));

-- Recalculate every persisted stage from its authoritative score so legacy rows
-- and all future writes share exactly the same eight thresholds.
UPDATE public.encounter_character_state
SET relationship_stage = public.story_relationship_stage_for_affinity(affinity)
WHERE relationship_stage IS DISTINCT FROM public.story_relationship_stage_for_affinity(affinity);
UPDATE public.story_relationship_states
SET relationship_stage = public.story_relationship_stage_for_affinity(affinity)
WHERE relationship_stage IS DISTINCT FROM public.story_relationship_stage_for_affinity(affinity);

CREATE TABLE IF NOT EXISTS public.relationship_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  session_id uuid NOT NULL REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id uuid REFERENCES public.characters(id) ON DELETE SET NULL,
  chat_mode text NOT NULL CHECK (chat_mode IN ('story','encounter')),
  relationship_scope_key text NOT NULL CHECK (char_length(relationship_scope_key) BETWEEN 1 AND 100),
  event_type text NOT NULL CHECK (event_type IN (
    'confession_accepted','engagement','marriage','divorce','breakup'
  )),
  relationship_status_after text NOT NULL CHECK (
    relationship_status_after IN ('single','dating','engaged','married','divorced')
  ),
  affinity_at_event integer NOT NULL CHECK (affinity_at_event BETWEEN -100 AND 100),
  relationship_stage_at_event text NOT NULL CHECK (relationship_stage_at_event IN (
    'hostile','dislike','wary','first_meeting',
    'acquaintance','close','intimate','special'
  )),
  event_note text NOT NULL DEFAULT '' CHECK (char_length(event_note) <= 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS relationship_events_owner_character_time_idx
  ON public.relationship_events(user_id, character_id, created_at DESC);
CREATE INDEX IF NOT EXISTS relationship_events_session_time_idx
  ON public.relationship_events(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS relationship_events_scope_character_time_idx
  ON public.relationship_events(user_id, character_id, relationship_scope_key, created_at DESC);

ALTER TABLE public.relationship_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.relationship_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.relationship_events TO service_role;

CREATE OR REPLACE FUNCTION public.validate_relationship_event_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_character_id uuid;
  v_chat_mode text;
BEGIN
  SELECT s.user_id,s.character_id,s.chat_mode
    INTO v_user_id,v_character_id,v_chat_mode
  FROM public.chat_sessions s WHERE s.id=NEW.session_id;
  IF NOT FOUND OR v_user_id IS DISTINCT FROM NEW.user_id
     OR v_character_id IS DISTINCT FROM NEW.character_id
     OR v_chat_mode IS DISTINCT FROM NEW.chat_mode THEN
    RAISE EXCEPTION 'relationship_event_session_mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_relationship_event_session() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS validate_relationship_event_session ON public.relationship_events;
CREATE TRIGGER validate_relationship_event_session
  BEFORE INSERT OR UPDATE OF session_id,user_id,character_id,chat_mode
  ON public.relationship_events
  FOR EACH ROW EXECUTE FUNCTION public.validate_relationship_event_session();

-- Only a trusted server may record a relationship milestone. The event type is
-- an assertion that the scene contains a mutually accepted transition; reaching
-- an affinity threshold alone never changes relationship_status.
CREATE OR REPLACE FUNCTION public.record_relationship_event(
  p_session_id uuid,
  p_idempotency_key uuid,
  p_event_type text,
  p_event_note text DEFAULT ''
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
  v_next_status text;
  v_existing public.relationship_events%ROWTYPE;
  v_turn_session_id uuid;
  v_scope_key text;
  v_shared boolean := false;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501';
  END IF;
  IF p_session_id IS NULL OR p_idempotency_key IS NULL OR p_event_type IS NULL
     OR p_event_type NOT IN ('confession_accepted','engagement','marriage','divorce','breakup')
     OR char_length(COALESCE(p_event_note,'')) > 500 THEN
    RAISE EXCEPTION 'invalid_relationship_event_input' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_session FROM public.chat_sessions
  WHERE id=p_session_id AND deleted_at IS NULL FOR KEY SHARE;
  IF NOT FOUND OR v_session.character_id IS NULL
     OR v_session.chat_mode NOT IN ('story','encounter') THEN
    RAISE EXCEPTION 'relationship_event_session_invalid' USING ERRCODE='23514';
  END IF;

  SELECT c.session_id INTO v_turn_session_id
  FROM public.chat_turn_charges c
  WHERE c.turn_id=p_idempotency_key AND c.user_id=v_session.user_id AND c.status='settled';
  IF NOT FOUND OR v_turn_session_id IS DISTINCT FROM p_session_id THEN
    RAISE EXCEPTION 'relationship_event_requires_settled_turn' USING ERRCODE='23514';
  END IF;

  SELECT * INTO v_existing FROM public.relationship_events
  WHERE idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.session_id IS DISTINCT FROM p_session_id
       OR v_existing.event_type IS DISTINCT FROM p_event_type THEN
      RAISE EXCEPTION 'relationship_event_idempotency_conflict' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object(
      'status','recorded','idempotent',true,
      'relationship_status',v_existing.relationship_status_after,
      'affinity',v_existing.affinity_at_event,
      'relationship_stage',v_existing.relationship_stage_at_event
    );
  END IF;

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
  v_stage := public.story_relationship_stage_for_affinity(v_affinity);
  v_scope_key := CASE
    WHEN v_session.chat_mode='encounter' OR v_shared THEN 'shared'
    ELSE 'story:' || p_session_id::text
  END;

  CASE p_event_type
    WHEN 'confession_accepted' THEN
      IF v_status NOT IN ('single','divorced') THEN
        RAISE EXCEPTION 'relationship_transition_not_allowed' USING ERRCODE='23514';
      END IF;
      v_next_status := 'dating';
    WHEN 'engagement' THEN
      IF v_status <> 'dating' THEN
        RAISE EXCEPTION 'relationship_transition_not_allowed' USING ERRCODE='23514';
      END IF;
      v_next_status := 'engaged';
    WHEN 'marriage' THEN
      IF v_status NOT IN ('dating','engaged') THEN
        RAISE EXCEPTION 'relationship_transition_not_allowed' USING ERRCODE='23514';
      END IF;
      v_next_status := 'married';
    WHEN 'divorce' THEN
      IF v_status <> 'married' THEN
        RAISE EXCEPTION 'relationship_transition_not_allowed' USING ERRCODE='23514';
      END IF;
      v_next_status := 'divorced';
    WHEN 'breakup' THEN
      IF v_status NOT IN ('dating','engaged') THEN
        RAISE EXCEPTION 'relationship_transition_not_allowed' USING ERRCODE='23514';
      END IF;
      v_next_status := 'single';
  END CASE;

  INSERT INTO public.relationship_events(
    idempotency_key,session_id,user_id,character_id,chat_mode,relationship_scope_key,event_type,
    relationship_status_after,affinity_at_event,relationship_stage_at_event,event_note
  ) VALUES (
    p_idempotency_key,p_session_id,v_session.user_id,v_session.character_id,
    v_session.chat_mode,v_scope_key,p_event_type,v_next_status,v_affinity,v_stage,
    COALESCE(p_event_note,'')
  );

  IF v_session.chat_mode='story' THEN
    UPDATE public.story_relationship_states
    SET relationship_status=v_next_status,updated_at=clock_timestamp()
    WHERE session_id=p_session_id AND user_id=v_session.user_id;
    IF v_shared THEN
      INSERT INTO public.encounter_character_state(
        user_id,character_id,affinity,relationship_stage,relationship_status,
        first_met_at,last_interaction_at,updated_at
      ) VALUES (
        v_session.user_id,v_session.character_id,v_affinity,v_stage,v_next_status,
        clock_timestamp(),clock_timestamp(),clock_timestamp()
      )
      ON CONFLICT(user_id,character_id) DO UPDATE SET
        relationship_status=EXCLUDED.relationship_status,updated_at=clock_timestamp();
      UPDATE public.story_relationship_states r
      SET relationship_status=v_next_status,updated_at=clock_timestamp()
      FROM public.chat_sessions s
      WHERE s.id=r.session_id AND s.user_id=v_session.user_id
        AND s.character_id=v_session.character_id AND s.chat_mode='story'
        AND s.deleted_at IS NULL AND COALESCE(s.session_data->>'affinityMode','independent')='shared';
    END IF;
  ELSE
    UPDATE public.encounter_character_state
    SET relationship_status=v_next_status,updated_at=clock_timestamp()
    WHERE user_id=v_session.user_id AND character_id=v_session.character_id;
    UPDATE public.story_relationship_states r
    SET relationship_status=v_next_status,updated_at=clock_timestamp()
    FROM public.chat_sessions s
    WHERE s.id=r.session_id AND s.user_id=v_session.user_id
      AND s.character_id=v_session.character_id AND s.chat_mode='story'
      AND s.deleted_at IS NULL AND COALESCE(s.session_data->>'affinityMode','independent')='shared';
  END IF;

  RETURN jsonb_build_object(
    'status','recorded','idempotent',false,
    'relationship_status',v_next_status,
    'affinity',v_affinity,'relationship_stage',v_stage
  );
END;
$$;
REVOKE ALL ON FUNCTION public.record_relationship_event(uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_relationship_event(uuid,uuid,text,text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.get_relationship_status(p_session_id uuid)
RETURNS TABLE(
  affinity integer,
  relationship_stage text,
  relationship_status text,
  events jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.chat_sessions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_session FROM public.chat_sessions
  WHERE id=p_session_id AND user_id=auth.uid() AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'relationship_session_not_found' USING ERRCODE='42501';
  END IF;

  IF v_session.chat_mode='story' THEN
    RETURN QUERY
    SELECT r.affinity,r.relationship_stage,r.relationship_status,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'event_type',e.event_type,'relationship_status_after',e.relationship_status_after,
          'affinity',e.affinity_at_event,'stage',e.relationship_stage_at_event,
          'note',e.event_note,'created_at',e.created_at
        ) ORDER BY e.created_at,e.id)
        FROM public.relationship_events e
        WHERE e.relationship_scope_key=CASE WHEN COALESCE(v_session.session_data->>'affinityMode','independent')='shared' THEN 'shared' ELSE 'story:' || p_session_id::text END AND e.user_id=auth.uid()
      ),'[]'::jsonb)
    FROM public.story_relationship_states r
    WHERE r.session_id=p_session_id AND r.user_id=auth.uid();
  ELSIF v_session.chat_mode='encounter' THEN
    RETURN QUERY
    SELECT c.affinity,c.relationship_stage,c.relationship_status,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'event_type',e.event_type,'relationship_status_after',e.relationship_status_after,
          'affinity',e.affinity_at_event,'stage',e.relationship_stage_at_event,
          'note',e.event_note,'created_at',e.created_at
        ) ORDER BY e.created_at,e.id)
        FROM public.relationship_events e
        WHERE e.user_id=auth.uid() AND e.character_id=v_session.character_id
          AND e.relationship_scope_key='shared'
      ),'[]'::jsonb)
    FROM public.encounter_character_state c
    WHERE c.user_id=auth.uid() AND c.character_id=v_session.character_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.get_relationship_status(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_relationship_status(uuid) TO authenticated;

COMMENT ON TABLE public.relationship_events IS
  'Append-only trusted relationship milestones with affinity/stage snapshots. Relationship status is independent of affinity-derived stage; events survive later stage changes.';


-- Extend the existing owner-scoped city-card RPC with the independent status label.
DROP FUNCTION IF EXISTS public.get_encounter_character_affinity(uuid);
CREATE FUNCTION public.get_encounter_character_affinity(p_character_id uuid)
RETURNS TABLE(affinity integer, relationship_stage text, relationship_status text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF p_character_id IS NULL THEN
    RAISE EXCEPTION 'Character ID is required' USING ERRCODE='22023';
  END IF;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT state.affinity,state.relationship_stage,state.relationship_status
  FROM public.encounter_character_state state
  WHERE state.user_id=v_user_id AND state.character_id=p_character_id
  LIMIT 1;
END;
$$;
REVOKE ALL ON FUNCTION public.get_encounter_character_affinity(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_encounter_character_affinity(uuid) TO authenticated;


-- Preserve the relationship status when a new Story snapshots an Encounter.
-- This overload delegates session creation to the existing atomic RPC, then
-- writes the independently snapshotted status before returning to the caller.
CREATE OR REPLACE FUNCTION public.create_story_session_with_relationship(
  p_session_id uuid,
  p_user_id uuid,
  p_character_id uuid,
  p_character_name text,
  p_character_snapshot jsonb,
  p_origin_mode text,
  p_source_encounter_session_id uuid,
  p_affinity integer,
  p_relationship_stage text,
  p_imported_memories jsonb,
  p_relationship_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session jsonb;
BEGIN
  IF p_relationship_status IS NULL OR p_relationship_status NOT IN
    ('single','dating','engaged','married','divorced') THEN
    RAISE EXCEPTION 'Invalid Story relationship status' USING ERRCODE='22023';
  END IF;
  v_session := public.create_story_session_with_relationship(
    p_session_id,p_user_id,p_character_id,p_character_name,p_character_snapshot,
    p_origin_mode,p_source_encounter_session_id,p_affinity,p_relationship_stage,p_imported_memories
  );
  UPDATE public.story_relationship_states
  SET relationship_status=p_relationship_status,updated_at=clock_timestamp()
  WHERE session_id=p_session_id AND user_id=p_user_id AND character_id=p_character_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Story relationship status snapshot was not created' USING ERRCODE='23503';
  END IF;
  RETURN v_session;
END;
$$;
REVOKE ALL ON FUNCTION public.create_story_session_with_relationship(
  uuid,uuid,uuid,text,jsonb,text,uuid,integer,text,jsonb,text
) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_story_session_with_relationship(
  uuid,uuid,uuid,text,jsonb,text,uuid,integer,text,jsonb,text
) TO service_role;
