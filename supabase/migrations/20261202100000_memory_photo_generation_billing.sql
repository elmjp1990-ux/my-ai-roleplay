-- Secure, idempotent 20-diamond memory-photo generation charges.
CREATE TABLE IF NOT EXISTS public.memory_photo_generation_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  chat_type text NOT NULL CHECK (chat_type IN ('single','group')),
  chat_id uuid NOT NULL,
  cost integer NOT NULL DEFAULT 20 CHECK (cost = 20),
  status text NOT NULL DEFAULT 'charged' CHECK (status IN ('charged','generated','refunded')),
  photo_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(request_id)
);
ALTER TABLE public.memory_photo_generation_charges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.memory_photo_generation_charges FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.memory_photo_generation_charges TO service_role;

CREATE OR REPLACE FUNCTION public.begin_memory_photo_generation(
  p_user_id uuid, p_request_id uuid, p_chat_type text, p_chat_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_charge public.memory_photo_generation_charges%ROWTYPE;
        v_wallet public.wallet_accounts%ROWTYPE;
        v_stale public.memory_photo_generation_charges%ROWTYPE;
        v_wallet_rows integer;
        v_job_active boolean;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_chat_id IS NULL OR p_chat_type IS NULL OR p_chat_type NOT IN ('single','group') THEN
    RAISE EXCEPTION 'invalid_memory_photo_charge_request' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.account_deletion_requests WHERE user_id=p_user_id) THEN
    RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE='42501';
  END IF;
  -- Recover charges left in-flight by a terminated Edge Function. This runs
  -- only for the authenticated owner supplied by the trusted Edge Function.
  FOR v_stale IN SELECT * FROM public.memory_photo_generation_charges c
    WHERE c.owner_id=p_user_id AND c.status='charged' AND c.created_at < now()-interval '15 minutes'
    FOR UPDATE
  LOOP
    -- Dynamic SQL keeps this first migration replayable before the async-job
    -- table exists. Once that table is installed, active jobs are excluded.
    BEGIN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.memory_photo_generation_jobs j WHERE j.request_id=$1 AND j.owner_id=$2 AND j.status IN (''queued'',''processing'') AND j.updated_at >= now()-interval ''15 minutes'')'
        INTO v_job_active USING v_stale.request_id,p_user_id;
    EXCEPTION WHEN undefined_table THEN
      v_job_active := false;
    END;
    IF v_job_active THEN CONTINUE; END IF;
    -- If the queue/worker has been silent for 15 minutes, terminate the stale
    -- job before refunding so a later cron tick cannot generate a free image.
    BEGIN
      EXECUTE 'UPDATE public.memory_photo_generation_jobs SET status=''failed'',error_code=''generation_job_stalled'',custom_scene='''',selected_character_ids=''{}''::uuid[],user_reference_path=NULL,completed_at=now(),updated_at=now(),lease_started_at=NULL WHERE request_id=$1 AND owner_id=$2 AND status IN (''queued'',''processing'') AND updated_at < now()-interval ''15 minutes'''
        USING v_stale.request_id,p_user_id;
    EXCEPTION WHEN undefined_table THEN
      NULL;
    END;
    UPDATE public.wallet_accounts SET diamonds=diamonds+20,updated_at=now() WHERE user_id=p_user_id;
    GET DIAGNOSTICS v_wallet_rows = ROW_COUNT;
    IF v_wallet_rows=0 THEN RAISE EXCEPTION 'wallet_refund_account_missing'; END IF;
    INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
      VALUES(p_user_id,'diamonds',20,'memory_photo_generation_refund',v_stale.request_id::text);
    UPDATE public.memory_photo_generation_charges SET status='refunded',updated_at=now() WHERE id=v_stale.id;
  END LOOP;
  IF p_chat_type='single' THEN
    PERFORM 1 FROM public.chat_sessions
      WHERE id=p_chat_id AND user_id=p_user_id AND deleted_at IS NULL
      FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.chat_groups
      WHERE id=p_chat_id AND owner_id=p_user_id AND archived_at IS NULL AND deleted_at IS NULL
      FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'chat_not_found_or_not_owned' USING ERRCODE='42501'; END IF;

  INSERT INTO public.memory_photo_generation_charges(owner_id,request_id,chat_type,chat_id)
  VALUES(p_user_id,p_request_id,p_chat_type,p_chat_id)
  ON CONFLICT(request_id) DO NOTHING;
  SELECT * INTO v_charge FROM public.memory_photo_generation_charges
    WHERE owner_id=p_user_id AND request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'memory_photo_request_key_conflict' USING ERRCODE='22023'; END IF;
  IF v_charge.chat_type<>p_chat_type OR v_charge.chat_id<>p_chat_id THEN
    RAISE EXCEPTION 'memory_photo_request_key_conflict' USING ERRCODE='22023';
  END IF;
  IF v_charge.status<>'charged' THEN
    RETURN jsonb_build_object('status',v_charge.status,'photo_id',v_charge.photo_id,'replayed',true);
  END IF;
  IF v_charge.created_at < now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'memory_photo_request_expired' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.wallet_transactions
      WHERE user_id=p_user_id AND biz_type='memory_photo_generation_charge'
        AND reference_id=p_request_id::text) THEN
    RETURN jsonb_build_object('status','charged','replayed',true);
  END IF;

  SELECT * INTO v_wallet FROM public.wallet_accounts WHERE user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_initialized'; END IF;
  IF COALESCE(v_wallet.diamonds,0)<20 THEN RAISE EXCEPTION 'memory_photo_insufficient_diamonds' USING ERRCODE='P0001'; END IF;
  UPDATE public.wallet_accounts SET diamonds=diamonds-20,updated_at=now() WHERE user_id=p_user_id;
  INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
  VALUES(p_user_id,'diamonds',-20,'memory_photo_generation_charge',p_request_id::text);
  RETURN jsonb_build_object('status','charged','cost',20,'balance_diamonds',v_wallet.diamonds-20,'replayed',false);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_memory_photo_generation(
  p_user_id uuid, p_request_id uuid, p_photo_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_charge public.memory_photo_generation_charges%ROWTYPE;
BEGIN
  SELECT * INTO v_charge FROM public.memory_photo_generation_charges
   WHERE owner_id=p_user_id AND request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'memory_photo_charge_not_found'; END IF;
  IF v_charge.status='generated' THEN
    IF v_charge.photo_id IS DISTINCT FROM p_photo_id THEN RAISE EXCEPTION 'memory_photo_finish_conflict'; END IF;
    RETURN jsonb_build_object('status','generated','photo_id',v_charge.photo_id,'replayed',true);
  END IF;
  IF v_charge.status<>'charged' THEN RAISE EXCEPTION 'memory_photo_charge_not_active'; END IF;
  UPDATE public.memory_photo_generation_charges SET status='generated',photo_id=p_photo_id,updated_at=now()
   WHERE id=v_charge.id;
  RETURN jsonb_build_object('status','generated','photo_id',p_photo_id,'replayed',false);
END;
$$;

CREATE OR REPLACE FUNCTION public.refund_memory_photo_generation(
  p_user_id uuid, p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_charge public.memory_photo_generation_charges%ROWTYPE;
BEGIN
  SELECT * INTO v_charge FROM public.memory_photo_generation_charges
   WHERE owner_id=p_user_id AND request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_charged'); END IF;
  IF v_charge.status='refunded' THEN RETURN jsonb_build_object('status','refunded','replayed',true); END IF;
  IF v_charge.status='generated' THEN RETURN jsonb_build_object('status','generated','refunded',false); END IF;
  UPDATE public.wallet_accounts SET diamonds=diamonds+20,updated_at=now() WHERE user_id=p_user_id;
  INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
  VALUES(p_user_id,'diamonds',20,'memory_photo_generation_refund',p_request_id::text);
  UPDATE public.memory_photo_generation_charges SET status='refunded',updated_at=now() WHERE id=v_charge.id;
  RETURN jsonb_build_object('status','refunded','replayed',false);
END;
$$;

REVOKE ALL ON FUNCTION public.begin_memory_photo_generation(uuid,uuid,text,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_memory_photo_generation(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_memory_photo_generation(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_memory_photo_generation(uuid,uuid,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_memory_photo_generation(uuid,uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_memory_photo_generation(uuid,uuid) TO service_role;
