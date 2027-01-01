-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234250 20261227100000_proactive_message_job_ledger
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Add a dedicated durable source and job ledger for system-initiated Story messages.
-- No scheduler or hosted database is enabled by this migration alone.
BEGIN;

ALTER TABLE public.chat_messages
  ADD COLUMN IF NOT EXISTS message_source text NOT NULL DEFAULT 'turn_reply';

ALTER TABLE public.chat_messages
  DROP CONSTRAINT IF EXISTS chat_messages_message_source_check;

ALTER TABLE public.chat_messages
  ADD CONSTRAINT chat_messages_message_source_check
  CHECK (message_source IN ('turn_reply','proactive'));

CREATE INDEX IF NOT EXISTS chat_messages_proactive_unread_idx
  ON public.chat_messages (session_id, created_at DESC, id DESC)
  WHERE role = 'assistant' AND message_source = 'proactive' AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.proactive_message_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 1 AND 160),
  session_id uuid NOT NULL REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id uuid REFERENCES public.characters(id) ON DELETE SET NULL,
  job_kind text NOT NULL CHECK (job_kind IN ('template','contextual_ai','special_event')),
  template_key text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','claimed','generated','sent','cancelled','failed')),
  generated_content text CHECK (generated_content IS NULL OR char_length(generated_content) BETWEEN 1 AND 1200),
  message_id uuid REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  attempt_count smallint NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claimed_at timestamptz,
  sent_at timestamptz,
  cancelled_at timestamptz,
  error_code text CHECK (error_code IS NULL OR char_length(error_code) <= 100),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object' AND pg_column_size(metadata) <= 4000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((job_kind = 'template' AND template_key IS NOT NULL) OR job_kind <> 'template')
);

CREATE INDEX IF NOT EXISTS proactive_message_jobs_ready_idx
  ON public.proactive_message_jobs (available_at, created_at)
  WHERE status IN ('queued','failed');

CREATE INDEX IF NOT EXISTS proactive_message_jobs_session_status_idx
  ON public.proactive_message_jobs (session_id, status, created_at DESC);

ALTER TABLE public.proactive_message_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.proactive_message_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.proactive_message_jobs TO service_role;

-- A candidate job is only queued after the active parent session is locked and
-- every suppression gate is checked against canonical persisted state.
CREATE OR REPLACE FUNCTION public.queue_proactive_message_job(
  p_session_id uuid,
  p_idempotency_key text,
  p_job_kind text,
  p_template_key text DEFAULT NULL,
  p_available_at timestamptz DEFAULT clock_timestamp()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_session public.chat_sessions%ROWTYPE;
  v_existing public.proactive_message_jobs%ROWTYPE;
  v_last_read_ms bigint := 0;
  v_unread_count integer := 0;
  v_latest_proactive_at timestamptz;
  v_latest_proactive_read boolean := false;
  v_player_replied_after_latest boolean := false;
  v_last_user_message_at timestamptz;
BEGIN
  IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_session_id IS NULL OR p_idempotency_key IS NULL
     OR char_length(p_idempotency_key) NOT BETWEEN 1 AND 160
     OR p_job_kind NOT IN ('template','contextual_ai','special_event')
     OR (p_job_kind = 'template' AND p_template_key IS NULL) THEN
    RAISE EXCEPTION 'invalid_proactive_message_job' USING ERRCODE = '22023';
  END IF;

  SELECT s.* INTO v_session
  FROM public.chat_sessions s
  WHERE s.id = p_session_id
  FOR UPDATE;
  IF NOT FOUND OR v_session.deleted_at IS NOT NULL
     OR v_session.status <> 'active'
     OR v_session.chat_mode <> 'story'
     OR COALESCE(v_session.session_data->>'archived','false') = 'true'
     OR NULLIF(v_session.session_data->>'archivedAt','') IS NOT NULL
     OR COALESCE(v_session.session_data->>'hidden','false') = 'true'
     OR EXISTS (SELECT 1 FROM public.account_deletion_requests d WHERE d.user_id = v_session.user_id) THEN
    RETURN jsonb_build_object('status','suppressed','reason','session_inactive_or_archived');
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
    AND m.role = 'assistant'
    AND m.message_source = 'proactive'
    AND m.deleted_at IS NULL
    AND (extract(epoch FROM m.created_at) * 1000)::bigint > v_last_read_ms;
  IF v_unread_count >= 2 THEN
    RETURN jsonb_build_object('status','suppressed','reason','unread_proactive_cap');
  END IF;

  SELECT m.created_at INTO v_latest_proactive_at
  FROM public.chat_messages m
  WHERE m.session_id = v_session.id
    AND m.role = 'assistant'
    AND m.message_source = 'proactive'
    AND m.deleted_at IS NULL
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT 1;

  IF v_latest_proactive_at IS NOT NULL THEN
    v_latest_proactive_read := (extract(epoch FROM v_latest_proactive_at) * 1000)::bigint <= v_last_read_ms;
    SELECT EXISTS (
      SELECT 1 FROM public.chat_messages m
      WHERE m.session_id = v_session.id
        AND m.role = 'user'
        AND m.deleted_at IS NULL
        AND m.created_at > v_latest_proactive_at
    ) INTO v_player_replied_after_latest;
    IF v_latest_proactive_read AND NOT v_player_replied_after_latest THEN
      RETURN jsonb_build_object('status','suppressed','reason','read_without_player_reply');
    END IF;
  END IF;

  SELECT m.created_at INTO v_last_user_message_at
  FROM public.chat_messages m
  WHERE m.session_id = v_session.id AND m.role = 'user' AND m.deleted_at IS NULL
  ORDER BY m.created_at DESC, m.id DESC LIMIT 1;

  IF v_last_user_message_at IS NOT NULL
     AND v_last_user_message_at > clock_timestamp() - interval '15 minutes' THEN
    RETURN jsonb_build_object('status','suppressed','reason','player_active');
  END IF;

  SELECT * INTO v_existing FROM public.proactive_message_jobs
  WHERE idempotency_key = p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF v_existing.session_id IS DISTINCT FROM p_session_id
       OR v_existing.job_kind IS DISTINCT FROM p_job_kind
       OR v_existing.template_key IS DISTINCT FROM p_template_key THEN
      RAISE EXCEPTION 'proactive_job_idempotency_conflict' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('status',v_existing.status,'idempotent',true,'job_id',v_existing.id);
  END IF;

  INSERT INTO public.proactive_message_jobs(
    idempotency_key,session_id,user_id,character_id,job_kind,template_key,available_at
  ) VALUES (
    p_idempotency_key,p_session_id,v_session.user_id,v_session.character_id,
    p_job_kind,p_template_key,COALESCE(p_available_at,clock_timestamp())
  ) RETURNING * INTO v_existing;

  RETURN jsonb_build_object('status','queued','idempotent',false,'job_id',v_existing.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.queue_proactive_message_job(uuid,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_proactive_message_job(uuid,text,text,text,timestamptz)
  TO service_role;

COMMENT ON COLUMN public.chat_messages.message_source IS
  'Distinguishes ordinary turn replies from system-initiated proactive character messages for unread caps and lifecycle policy.';
COMMENT ON TABLE public.proactive_message_jobs IS
  'Durable idempotent queue for template-first proactive messages. Runtime scheduler and sender are separate follow-up changes.';

COMMIT;
