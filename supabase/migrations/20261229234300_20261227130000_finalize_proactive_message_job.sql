-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234300 20261227130000_finalize_proactive_message_job
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Atomic final persistence for a generated proactive message.
-- A trusted worker must claim a job and set generated_content/status='generated'
-- before this RPC. This function does not call AI or notify clients.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_chat_turn_assistant_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_charge public.chat_turn_charges%rowtype;
  v_proactive_job public.proactive_message_jobs%rowtype;
  v_proactive_job_id uuid;
BEGIN
  -- Always serialize message insertion against session deletion/archive lifecycle.
  PERFORM 1 FROM public.chat_sessions s
  WHERE s.id = NEW.session_id AND s.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'chat_session_not_found_or_deleted'; END IF;

  IF NEW.role = 'assistant' AND NEW.message_source = 'proactive' THEN
    IF COALESCE(auth.role(),'') <> 'service_role' THEN
      RAISE EXCEPTION 'proactive_assistant_insert_requires_service_role' USING ERRCODE = '42501';
    END IF;
    v_proactive_job_id := NULLIF(current_setting('app.proactive_message_job_id', true),'')::uuid;
    IF v_proactive_job_id IS NULL THEN
      RAISE EXCEPTION 'proactive_assistant_insert_requires_job_context';
    END IF;
    SELECT j.* INTO v_proactive_job
    FROM public.proactive_message_jobs j
    WHERE j.id = v_proactive_job_id
    FOR UPDATE;
    IF NOT FOUND
       OR v_proactive_job.status IS DISTINCT FROM 'generated'
       OR v_proactive_job.session_id IS DISTINCT FROM NEW.session_id
       OR v_proactive_job.generated_content IS DISTINCT FROM NEW.content
       OR char_length(btrim(COALESCE(NEW.content,''))) = 0 THEN
      RAISE EXCEPTION 'proactive_assistant_insert_job_validation_failed';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.message_source IS DISTINCT FROM 'turn_reply' THEN
    RAISE EXCEPTION 'unsupported_chat_message_source';
  END IF;

  SELECT c.* INTO v_charge
  FROM public.chat_turn_charges c
  WHERE c.expected_assistant_message_id = NEW.id
  FOR UPDATE;
  IF FOUND THEN
    IF NEW.role IS DISTINCT FROM 'assistant' THEN
      RAISE EXCEPTION 'expected_assistant_message_id_role_conflict';
    END IF;
    IF NEW.session_id IS DISTINCT FROM v_charge.session_id THEN
      RAISE EXCEPTION 'expected_assistant_message_session_conflict';
    END IF;
    IF v_charge.status IS DISTINCT FROM 'reserved'
       AND v_charge.status IS DISTINCT FROM 'needs_reconciliation' THEN
      RAISE EXCEPTION 'assistant_insert_requires_unresolved_charge';
    END IF;
    IF char_length(btrim(COALESCE(NEW.content,''))) = 0 THEN
      RAISE EXCEPTION 'assistant_reply_content_required';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.role = 'assistant' THEN
    RAISE EXCEPTION 'assistant_reply_requires_chat_turn';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_proactive_message_job(p_job_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_session public.chat_sessions%ROWTYPE;
  v_job public.proactive_message_jobs%ROWTYPE;
  v_message_id uuid;
  v_last_read_ms bigint := 0;
  v_unread_count integer := 0;
  v_latest_proactive_at timestamptz;
  v_latest_proactive_read boolean := false;
  v_player_replied_after_latest boolean := false;
  v_last_user_message_at timestamptz;
  v_affinity integer := 0;
  v_personality_traits text[] := ARRAY['neutral']::text[];
  v_min_interval interval;
BEGIN
  IF COALESCE(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_job_id IS NULL THEN RAISE EXCEPTION 'proactive_job_id_required' USING ERRCODE = '22023'; END IF;

  -- Parent first, then child/job: match the chat lifecycle lock order.
  SELECT s.* INTO v_session
  FROM public.chat_sessions s
  JOIN public.proactive_message_jobs j ON j.session_id = s.id
  WHERE j.id = p_job_id
  FOR UPDATE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'proactive_job_session_not_found'; END IF;

  SELECT j.* INTO v_job
  FROM public.proactive_message_jobs j
  WHERE j.id = p_job_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'proactive_job_not_found'; END IF;

  IF v_job.status = 'sent' AND v_job.message_id IS NOT NULL THEN
    RETURN v_job.message_id;
  END IF;
  IF v_job.status IS DISTINCT FROM 'generated'
     OR NULLIF(btrim(v_job.generated_content),'') IS NULL THEN
    RAISE EXCEPTION 'proactive_job_not_ready_for_send';
  END IF;

  IF v_session.user_id IS DISTINCT FROM v_job.user_id
     OR v_session.deleted_at IS NOT NULL
     OR v_session.status IS DISTINCT FROM 'active'
     OR v_session.chat_mode IS DISTINCT FROM 'story'
     OR COALESCE(v_session.session_data->>'archived','false') = 'true'
     OR NULLIF(v_session.session_data->>'archivedAt','') IS NOT NULL
     OR COALESCE(v_session.session_data->>'hidden','false') = 'true'
     OR EXISTS (SELECT 1 FROM public.account_deletion_requests d WHERE d.user_id = v_session.user_id) THEN
    UPDATE public.proactive_message_jobs
    SET status='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp(),
        error_code='session_inactive_or_archived'
    WHERE id=p_job_id;
    RETURN NULL;
  END IF;

  SELECT r.last_read_at INTO v_last_read_ms
  FROM public.chat_conversation_read_states r
  WHERE r.user_id = v_session.user_id
    AND r.conversation_type = 'single'
    AND r.conversation_id = v_session.id;
  v_last_read_ms := GREATEST(COALESCE(v_last_read_ms,0),
    CASE WHEN COALESCE(v_session.session_data->>'lastReadAt','') ~ '^[0-9]+$'
      THEN (v_session.session_data->>'lastReadAt')::bigint ELSE 0 END);

  SELECT count(*)::integer INTO v_unread_count
  FROM public.chat_messages m
  WHERE m.session_id = v_session.id
    AND m.role = 'assistant' AND m.message_source = 'proactive'
    AND m.deleted_at IS NULL
    AND (extract(epoch FROM m.created_at) * 1000)::bigint > v_last_read_ms;
  IF v_unread_count >= 2 THEN
    UPDATE public.proactive_message_jobs
    SET status='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp(),
        error_code='unread_proactive_cap'
    WHERE id=p_job_id;
    RETURN NULL;
  END IF;

  SELECT m.created_at INTO v_latest_proactive_at
  FROM public.chat_messages m
  WHERE m.session_id = v_session.id
    AND m.role = 'assistant' AND m.message_source = 'proactive'
    AND m.deleted_at IS NULL
  ORDER BY m.created_at DESC,m.id DESC LIMIT 1;
  IF v_latest_proactive_at IS NOT NULL THEN
    SELECT COALESCE(r.affinity,0),
           public.proactive_personality_trait_keys(to_jsonb(pi)->'personality_profile')
    INTO v_affinity,v_personality_traits
    FROM public.story_relationship_states r
    LEFT JOIN public.character_private_info pi
      ON pi.character_id=v_session.character_id
     AND pi.author_id::text=COALESCE(v_session.character_snapshot->>'authorId',v_session.character_snapshot->>'author_id')
    WHERE r.session_id=v_session.id AND r.user_id=v_session.user_id;
    v_min_interval := public.calculate_proactive_message_min_interval(
      LEAST(GREATEST(COALESCE(v_affinity,0),-100),100),
      COALESCE(v_personality_traits,ARRAY['neutral']::text[])
    );
    IF v_latest_proactive_at > clock_timestamp() - v_min_interval THEN
      UPDATE public.proactive_message_jobs
      SET status='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp(),
          error_code='proactive_cooldown'
      WHERE id=p_job_id;
      RETURN NULL;
    END IF;
    v_latest_proactive_read := (extract(epoch FROM v_latest_proactive_at) * 1000)::bigint <= v_last_read_ms;
    SELECT EXISTS (
      SELECT 1 FROM public.chat_messages m
      WHERE m.session_id = v_session.id AND m.role = 'user'
        AND m.deleted_at IS NULL AND m.created_at > v_latest_proactive_at
    ) INTO v_player_replied_after_latest;
    IF v_latest_proactive_read AND NOT v_player_replied_after_latest THEN
      UPDATE public.proactive_message_jobs
      SET status='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp(),
          error_code='read_without_player_reply'
      WHERE id=p_job_id;
      RETURN NULL;
    END IF;
  END IF;

  SELECT m.created_at INTO v_last_user_message_at
  FROM public.chat_messages m
  WHERE m.session_id = v_session.id AND m.role = 'user' AND m.deleted_at IS NULL
  ORDER BY m.created_at DESC,m.id DESC LIMIT 1;
  IF v_last_user_message_at IS NOT NULL
     AND v_last_user_message_at > clock_timestamp() - interval '15 minutes' THEN
    UPDATE public.proactive_message_jobs
    SET status='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp(),
        error_code='player_active'
    WHERE id=p_job_id;
    RETURN NULL;
  END IF;

  v_message_id := gen_random_uuid();
  PERFORM pg_catalog.set_config('app.proactive_message_job_id',p_job_id::text,true);
  INSERT INTO public.chat_messages(id,session_id,role,content,message_source)
  VALUES(v_message_id,v_session.id,'assistant',v_job.generated_content,'proactive');

  UPDATE public.proactive_message_jobs
  SET status='sent',message_id=v_message_id,sent_at=clock_timestamp(),
      updated_at=clock_timestamp(),error_code=NULL
  WHERE id=p_job_id AND status='generated';
  IF NOT FOUND THEN RAISE EXCEPTION 'proactive_job_state_changed_during_send'; END IF;

  RETURN v_message_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.finalize_proactive_message_job(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_proactive_message_job(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.guard_chat_turn_assistant_insert()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_chat_turn_assistant_insert()
  TO service_role;

COMMENT ON FUNCTION public.finalize_proactive_message_job(uuid) IS
  'Atomically revalidates an eligible Story session, inserts a tagged proactive assistant message, and marks its generated job sent. No AI call or notification is performed.';

COMMIT;
