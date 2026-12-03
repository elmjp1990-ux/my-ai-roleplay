-- Durable, pollable memory-photo jobs. Provider attempts are processed one per scheduled Edge Function invocation.
CREATE TABLE IF NOT EXISTS public.memory_photo_generation_jobs (
  request_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  chat_type text NOT NULL CHECK (chat_type IN ('single','group')),
  chat_id uuid NOT NULL,
  selected_character_ids uuid[] NOT NULL DEFAULT '{}',
  custom_scene text NOT NULL DEFAULT '',
  user_reference_path text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','succeeded','failed')),
  model_index smallint NOT NULL DEFAULT 0 CHECK (model_index BETWEEN 0 AND 1),
  attempts jsonb NOT NULL DEFAULT '[]'::jsonb,
  photo_id uuid,
  error_code text,
  lease_started_at timestamptz,
  worker_claim_count integer NOT NULL DEFAULT 0 CHECK (worker_claim_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS memory_photo_generation_jobs_queue_idx
  ON public.memory_photo_generation_jobs(status, created_at)
  WHERE status IN ('queued','processing');
ALTER TABLE public.memory_photo_generation_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.memory_photo_generation_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.memory_photo_generation_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_memory_photo_generation(
  p_user_id uuid,
  p_request_id uuid,
  p_chat_type text,
  p_chat_id uuid,
  p_selected_character_ids uuid[],
  p_custom_scene text,
  p_user_reference_path text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_charge jsonb;
        v_job public.memory_photo_generation_jobs%ROWTYPE;
        v_inserted integer;
BEGIN
  -- Check the globally unique job key before touching billing. This makes a
  -- replay of a completed request return the durable job status, not the
  -- billing ledger's internal "generated" status.
  SELECT * INTO v_job FROM public.memory_photo_generation_jobs WHERE request_id=p_request_id;
  IF FOUND THEN
    IF v_job.owner_id<>p_user_id OR v_job.chat_type<>p_chat_type OR v_job.chat_id<>p_chat_id THEN
      RAISE EXCEPTION 'memory_photo_job_key_conflict' USING ERRCODE='22023';
    END IF;
    RETURN jsonb_build_object('request_id',p_request_id,'status',v_job.status,'replayed',true,'photo_id',v_job.photo_id);
  END IF;
  v_charge := public.begin_memory_photo_generation(p_user_id,p_request_id,p_chat_type,p_chat_id);
  IF COALESCE(v_charge->>'status','')<>'charged' THEN
    RETURN v_charge || jsonb_build_object('request_id',p_request_id);
  END IF;
  INSERT INTO public.memory_photo_generation_jobs(
    request_id,owner_id,chat_type,chat_id,selected_character_ids,custom_scene,user_reference_path
  ) VALUES (
    p_request_id,p_user_id,p_chat_type,p_chat_id,
    COALESCE(p_selected_character_ids,'{}'::uuid[]),
    left(COALESCE(p_custom_scene,''),1200),
    CASE WHEN p_user_reference_path IS NULL OR p_user_reference_path='' THEN NULL ELSE p_user_reference_path END
  ) ON CONFLICT(request_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  SELECT * INTO v_job FROM public.memory_photo_generation_jobs WHERE request_id=p_request_id;
  IF NOT FOUND OR v_job.owner_id<>p_user_id OR v_job.chat_type<>p_chat_type OR v_job.chat_id<>p_chat_id THEN
    RAISE EXCEPTION 'memory_photo_job_key_conflict' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('request_id',p_request_id,'status',v_job.status,'replayed',v_inserted=0,'cost',20);
END;
$$;

CREATE OR REPLACE FUNCTION public.expire_stale_memory_photo_generation_jobs(
  p_owner_id uuid DEFAULT NULL,
  p_request_id uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_job public.memory_photo_generation_jobs%ROWTYPE;
        v_expired integer := 0;
BEGIN
  FOR v_job IN
    SELECT * FROM public.memory_photo_generation_jobs
    WHERE status IN ('queued','processing')
      AND (
        updated_at < now()-interval '15 minutes'
        OR (status='processing' AND lease_started_at IS NOT NULL
            AND lease_started_at < now()-interval '4 minutes' AND worker_claim_count >= 3)
      )
      AND (p_owner_id IS NULL OR owner_id=p_owner_id)
      AND (p_request_id IS NULL OR request_id=p_request_id)
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.memory_photo_generation_jobs
      SET status='failed',
          error_code=CASE WHEN v_job.status='processing' AND v_job.worker_claim_count >= 3
                               AND v_job.lease_started_at < now()-interval '4 minutes'
                          THEN 'generation_worker_crash_limit' ELSE 'generation_job_stalled' END,
          custom_scene='',
          selected_character_ids='{}'::uuid[],
          completed_at=now(),updated_at=now(),lease_started_at=NULL
      WHERE request_id=v_job.request_id;
    PERFORM public.refund_memory_photo_generation(v_job.owner_id,v_job.request_id);
    v_expired := v_expired + 1;
  END LOOP;
  RETURN v_expired;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_memory_photo_generation_job()
RETURNS TABLE (
  request_id uuid, owner_id uuid, chat_type text, chat_id uuid,
  selected_character_ids uuid[], custom_scene text, user_reference_path text,
  model_index smallint, attempts jsonb
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_job public.memory_photo_generation_jobs%ROWTYPE;
BEGIN
  PERFORM public.expire_stale_memory_photo_generation_jobs(NULL,NULL);
  DELETE FROM public.memory_photo_generation_jobs AS expired_job
    WHERE expired_job.status IN ('succeeded','failed') AND expired_job.user_reference_path IS NULL
      AND expired_job.completed_at < now()-interval '30 days';
  SELECT * INTO v_job
  FROM public.memory_photo_generation_jobs j
  WHERE j.status='queued'
     OR (j.status='processing' AND j.lease_started_at < now()-interval '4 minutes')
  ORDER BY j.created_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.memory_photo_generation_jobs
    SET status='processing',lease_started_at=now(),updated_at=now(),
        worker_claim_count=worker_claim_count+1
    WHERE memory_photo_generation_jobs.request_id=v_job.request_id;
  RETURN QUERY SELECT v_job.request_id,v_job.owner_id,v_job.chat_type,v_job.chat_id,
    v_job.selected_character_ids,v_job.custom_scene,v_job.user_reference_path,
    v_job.model_index,v_job.attempts;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_memory_photo_generation_attempt(
  p_request_id uuid, p_model_index smallint, p_attempt jsonb, p_retry boolean, p_error_code text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_job public.memory_photo_generation_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.memory_photo_generation_jobs
    WHERE request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'memory_photo_job_not_found'; END IF;
  IF v_job.status IN ('succeeded','failed') THEN
    RETURN jsonb_build_object('status',v_job.status,'replayed',true);
  END IF;
  UPDATE public.memory_photo_generation_jobs
    SET attempts=attempts || jsonb_build_array(p_attempt),
        model_index=CASE WHEN p_retry THEN p_model_index+1 ELSE p_model_index END,
        status=CASE WHEN p_retry THEN 'queued' ELSE 'failed' END,
        error_code=CASE WHEN p_retry THEN NULL ELSE left(COALESCE(p_error_code,''),240) END,
        lease_started_at=NULL,
        completed_at=CASE WHEN p_retry THEN NULL ELSE now() END,
        custom_scene=CASE WHEN p_retry THEN custom_scene ELSE '' END,
        selected_character_ids=CASE WHEN p_retry THEN selected_character_ids ELSE '{}'::uuid[] END,
        -- Keep the temporary key until the worker confirms R2 deletion; otherwise a failed cleanup becomes an orphan.
        updated_at=now()
    WHERE request_id=p_request_id;
  IF NOT p_retry THEN
    PERFORM public.refund_memory_photo_generation(v_job.owner_id,p_request_id);
  END IF;
  RETURN jsonb_build_object('status',CASE WHEN p_retry THEN 'queued' ELSE 'failed' END);
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_memory_photo_generation_job(
  p_request_id uuid, p_photo_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_job public.memory_photo_generation_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.memory_photo_generation_jobs
    WHERE request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'memory_photo_job_not_found'; END IF;
  IF v_job.status='succeeded' THEN
    IF v_job.photo_id IS DISTINCT FROM p_photo_id THEN RAISE EXCEPTION 'memory_photo_job_finish_conflict'; END IF;
    RETURN jsonb_build_object('status','succeeded','replayed',true);
  END IF;
  IF v_job.status<>'processing' THEN RAISE EXCEPTION 'memory_photo_job_not_processing'; END IF;
  PERFORM public.finish_memory_photo_generation(v_job.owner_id,p_request_id,p_photo_id);
  UPDATE public.memory_photo_generation_jobs
    SET status='succeeded',photo_id=p_photo_id,custom_scene='',selected_character_ids='{}'::uuid[],
        completed_at=now(),updated_at=now(),lease_started_at=NULL
    WHERE request_id=p_request_id;
  RETURN jsonb_build_object('status','succeeded','photo_id',p_photo_id,'replayed',false);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_memory_photo_generation_job(p_user_id uuid,p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_result jsonb;
BEGIN
  -- Status polling itself can recover a stalled job even if the cron worker is down.
  PERFORM public.expire_stale_memory_photo_generation_jobs(p_user_id,p_request_id);
  SELECT jsonb_build_object(
    'request_id',request_id,'status',status,'photo_id',photo_id,
    'error_code',error_code,'attempts',attempts,'model_index',model_index,'created_at',created_at,'completed_at',completed_at
  ) INTO v_result
  FROM public.memory_photo_generation_jobs
  WHERE owner_id=p_user_id AND request_id=p_request_id;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_memory_photo_generation(uuid,uuid,text,uuid,uuid[],text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_stale_memory_photo_generation_jobs(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_memory_photo_generation_job() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_memory_photo_generation_attempt(uuid,smallint,jsonb,boolean,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_memory_photo_generation_job(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_memory_photo_generation_job(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_memory_photo_generation(uuid,uuid,text,uuid,uuid[],text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_stale_memory_photo_generation_jobs(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_memory_photo_generation_job() TO service_role;
GRANT EXECUTE ON FUNCTION public.record_memory_photo_generation_attempt(uuid,smallint,jsonb,boolean,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_memory_photo_generation_job(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_memory_photo_generation_job(uuid,uuid) TO service_role;
