-- Image-generation vouchers are one-use wallet resources for AI memory-photo generation.
-- A voucher always takes priority over diamonds; refunds restore the exact resource charged.

ALTER TABLE public.wallet_accounts
  ADD COLUMN IF NOT EXISTS image_generation_vouchers integer NOT NULL DEFAULT 0;

DO $voucher_balance_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.wallet_accounts'::regclass
      AND conname='wallet_accounts_image_generation_vouchers_nonnegative'
  ) THEN
    ALTER TABLE public.wallet_accounts
      ADD CONSTRAINT wallet_accounts_image_generation_vouchers_nonnegative
      CHECK (image_generation_vouchers >= 0);
  END IF;
END
$voucher_balance_constraint$;

ALTER TABLE public.memory_photo_generation_charges
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'diamonds';

DO $photo_payment_method_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.memory_photo_generation_charges'::regclass
      AND conname='memory_photo_generation_charges_payment_method_check'
  ) THEN
    ALTER TABLE public.memory_photo_generation_charges
      ADD CONSTRAINT memory_photo_generation_charges_payment_method_check
      CHECK (payment_method IN ('voucher','diamonds'));
  END IF;
END
$photo_payment_method_constraint$;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_transactions_memory_photo_voucher_idempotency_uidx
  ON public.wallet_transactions(user_id, reference_id, biz_type)
  WHERE currency_type='image_generation_vouchers'
    AND biz_type IN ('memory_photo_generation_voucher_grant','memory_photo_generation_voucher_charge','memory_photo_generation_voucher_refund');

COMMENT ON COLUMN public.wallet_accounts.image_generation_vouchers IS
  'Available one-use AI image-generation vouchers. Consumed before diamonds for memory-photo generation.';

CREATE OR REPLACE FUNCTION public.get_my_image_generation_voucher_balance()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_balance integer;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION '請先登入' USING ERRCODE='42501'; END IF;
  SELECT COALESCE(image_generation_vouchers,0) INTO v_balance
  FROM public.wallet_accounts WHERE user_id=v_user_id;
  RETURN COALESCE(v_balance,0);
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_image_generation_voucher_balance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_image_generation_voucher_balance() TO authenticated;

-- Trusted server-side issuance hook for promotions, support grants, or future voucher packs.
-- Clients cannot mint vouchers; each grant reference can be applied only once per user.
CREATE OR REPLACE FUNCTION public.grant_image_generation_vouchers(
  p_user_id uuid, p_amount integer, p_reference_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $grant_image_vouchers$
DECLARE
  v_balance integer;
BEGIN
  IF p_user_id IS NULL OR p_amount IS NULL OR p_amount<1 OR p_amount>1000
     OR NULLIF(btrim(p_reference_id),'') IS NULL OR length(p_reference_id)>200 THEN
    RAISE EXCEPTION 'invalid_image_generation_voucher_grant' USING ERRCODE='22023';
  END IF;
  SELECT image_generation_vouchers INTO v_balance
    FROM public.wallet_accounts WHERE user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_initialized'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.wallet_transactions
    WHERE user_id=p_user_id AND currency_type='image_generation_vouchers'
      AND biz_type='memory_photo_generation_voucher_grant'
      AND reference_id=p_reference_id
  ) THEN
    RETURN jsonb_build_object(
      'status','granted','replayed',true,
      'balance_image_generation_vouchers',v_balance
    );
  END IF;

  UPDATE public.wallet_accounts
    SET image_generation_vouchers=image_generation_vouchers+p_amount,updated_at=now()
    WHERE user_id=p_user_id
    RETURNING image_generation_vouchers INTO v_balance;
  INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
    VALUES(p_user_id,'image_generation_vouchers',p_amount,'memory_photo_generation_voucher_grant',p_reference_id);
  RETURN jsonb_build_object(
    'status','granted','replayed',false,
    'granted',p_amount,'balance_image_generation_vouchers',v_balance
  );
END;
$grant_image_vouchers$;
REVOKE ALL ON FUNCTION public.grant_image_generation_vouchers(uuid,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_image_generation_vouchers(uuid,integer,text) TO service_role;

CREATE OR REPLACE FUNCTION public.begin_memory_photo_generation(
  p_user_id uuid, p_request_id uuid, p_chat_type text, p_chat_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_charge public.memory_photo_generation_charges%ROWTYPE;
  v_wallet public.wallet_accounts%ROWTYPE;
  v_stale public.memory_photo_generation_charges%ROWTYPE;
  v_wallet_rows integer;
  v_job_active boolean;
  v_payment_method text;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_chat_id IS NULL OR p_chat_type IS NULL OR p_chat_type NOT IN ('single','group') THEN
    RAISE EXCEPTION 'invalid_memory_photo_charge_request' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.account_deletion_requests WHERE user_id=p_user_id) THEN
    RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE='42501';
  END IF;

  -- Recover abandoned reservations by refunding the same resource originally consumed.
  FOR v_stale IN
    SELECT * FROM public.memory_photo_generation_charges c
    WHERE c.owner_id=p_user_id AND c.status='charged' AND c.created_at < now()-interval '15 minutes'
    FOR UPDATE
  LOOP
    BEGIN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.memory_photo_generation_jobs j WHERE j.request_id=$1 AND j.owner_id=$2 AND j.status IN (''queued'',''processing''))'
        INTO v_job_active USING v_stale.request_id,p_user_id;
    EXCEPTION WHEN undefined_table THEN
      v_job_active := false;
    END;
    IF v_job_active THEN CONTINUE; END IF;

    IF v_stale.payment_method='voucher' THEN
      UPDATE public.wallet_accounts
        SET image_generation_vouchers=image_generation_vouchers+1,updated_at=now()
        WHERE user_id=p_user_id;
      GET DIAGNOSTICS v_wallet_rows = ROW_COUNT;
      IF v_wallet_rows=0 THEN RAISE EXCEPTION 'wallet_refund_account_missing'; END IF;
      INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
        VALUES(p_user_id,'image_generation_vouchers',1,'memory_photo_generation_voucher_refund',v_stale.request_id::text);
    ELSE
      UPDATE public.wallet_accounts SET diamonds=diamonds+20,updated_at=now() WHERE user_id=p_user_id;
      GET DIAGNOSTICS v_wallet_rows = ROW_COUNT;
      IF v_wallet_rows=0 THEN RAISE EXCEPTION 'wallet_refund_account_missing'; END IF;
      INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
        VALUES(p_user_id,'diamonds',20,'memory_photo_generation_refund',v_stale.request_id::text);
    END IF;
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
    RETURN jsonb_build_object('status',v_charge.status,'photo_id',v_charge.photo_id,'payment_method',v_charge.payment_method,'replayed',true);
  END IF;
  IF v_charge.created_at < now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'memory_photo_request_expired' USING ERRCODE='55000';
  END IF;

  IF v_charge.payment_method='voucher' THEN
    IF EXISTS (
      SELECT 1 FROM public.wallet_transactions
      WHERE user_id=p_user_id AND currency_type='image_generation_vouchers'
        AND biz_type='memory_photo_generation_voucher_charge' AND reference_id=p_request_id::text
    ) THEN
      RETURN jsonb_build_object('status','charged','payment_method','voucher','replayed',true);
    END IF;
  ELSIF EXISTS (
    SELECT 1 FROM public.wallet_transactions
    WHERE user_id=p_user_id AND currency_type='diamonds'
      AND biz_type='memory_photo_generation_charge' AND reference_id=p_request_id::text
  ) THEN
    RETURN jsonb_build_object('status','charged','payment_method','diamonds','replayed',true);
  END IF;

  SELECT * INTO v_wallet FROM public.wallet_accounts WHERE user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_initialized'; END IF;

  IF COALESCE(v_wallet.image_generation_vouchers,0)>0 THEN
    v_payment_method := 'voucher';
    UPDATE public.wallet_accounts
      SET image_generation_vouchers=image_generation_vouchers-1,updated_at=now()
      WHERE user_id=p_user_id;
    UPDATE public.memory_photo_generation_charges
      SET payment_method='voucher',updated_at=now()
      WHERE id=v_charge.id;
    INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
      VALUES(p_user_id,'image_generation_vouchers',-1,'memory_photo_generation_voucher_charge',p_request_id::text);
    RETURN jsonb_build_object(
      'status','charged','payment_method','voucher','cost',20,
      'balance_diamonds',v_wallet.diamonds,
      'balance_image_generation_vouchers',v_wallet.image_generation_vouchers-1,
      'replayed',false
    );
  END IF;

  IF COALESCE(v_wallet.diamonds,0)<20 THEN
    RAISE EXCEPTION 'memory_photo_insufficient_diamonds' USING ERRCODE='P0001';
  END IF;
  v_payment_method := 'diamonds';
  UPDATE public.wallet_accounts SET diamonds=diamonds-20,updated_at=now() WHERE user_id=p_user_id;
  UPDATE public.memory_photo_generation_charges
    SET payment_method='diamonds',updated_at=now()
    WHERE id=v_charge.id;
  INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
    VALUES(p_user_id,'diamonds',-20,'memory_photo_generation_charge',p_request_id::text);
  RETURN jsonb_build_object(
    'status','charged','payment_method',v_payment_method,'cost',20,
    'balance_diamonds',v_wallet.diamonds-20,
    'balance_image_generation_vouchers',COALESCE(v_wallet.image_generation_vouchers,0),
    'replayed',false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.refund_memory_photo_generation(
  p_user_id uuid, p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_charge public.memory_photo_generation_charges%ROWTYPE;
  v_wallet_rows integer;
BEGIN
  SELECT * INTO v_charge FROM public.memory_photo_generation_charges
   WHERE owner_id=p_user_id AND request_id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_charged'); END IF;
  IF v_charge.status='refunded' THEN
    RETURN jsonb_build_object('status','refunded','payment_method',v_charge.payment_method,'replayed',true);
  END IF;
  IF v_charge.status='generated' THEN
    RETURN jsonb_build_object('status','generated','refunded',false);
  END IF;

  IF v_charge.payment_method='voucher' THEN
    UPDATE public.wallet_accounts
      SET image_generation_vouchers=image_generation_vouchers+1,updated_at=now()
      WHERE user_id=p_user_id;
    GET DIAGNOSTICS v_wallet_rows = ROW_COUNT;
    IF v_wallet_rows=0 THEN RAISE EXCEPTION 'wallet_refund_account_missing'; END IF;
    INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
      VALUES(p_user_id,'image_generation_vouchers',1,'memory_photo_generation_voucher_refund',p_request_id::text);
  ELSE
    UPDATE public.wallet_accounts SET diamonds=diamonds+20,updated_at=now() WHERE user_id=p_user_id;
    GET DIAGNOSTICS v_wallet_rows = ROW_COUNT;
    IF v_wallet_rows=0 THEN RAISE EXCEPTION 'wallet_refund_account_missing'; END IF;
    INSERT INTO public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
      VALUES(p_user_id,'diamonds',20,'memory_photo_generation_refund',p_request_id::text);
  END IF;
  UPDATE public.memory_photo_generation_charges SET status='refunded',updated_at=now() WHERE id=v_charge.id;
  RETURN jsonb_build_object('status','refunded','payment_method',v_charge.payment_method,'replayed',false);
END;
$$;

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
DECLARE
  v_charge jsonb;
  v_job public.memory_photo_generation_jobs%ROWTYPE;
  v_inserted integer;
  v_payment_method text;
BEGIN
  SELECT * INTO v_job FROM public.memory_photo_generation_jobs WHERE request_id=p_request_id;
  IF FOUND THEN
    IF v_job.owner_id<>p_user_id OR v_job.chat_type<>p_chat_type OR v_job.chat_id<>p_chat_id THEN
      RAISE EXCEPTION 'memory_photo_job_key_conflict' USING ERRCODE='22023';
    END IF;
    SELECT payment_method INTO v_payment_method
      FROM public.memory_photo_generation_charges
      WHERE owner_id=p_user_id AND request_id=p_request_id;
    RETURN jsonb_build_object(
      'request_id',p_request_id,'status',v_job.status,'replayed',true,
      'photo_id',v_job.photo_id,'payment_method',COALESCE(v_payment_method,'diamonds')
    );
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
  RETURN jsonb_build_object(
    'request_id',p_request_id,'status',v_job.status,'replayed',v_inserted=0,
    'cost',20,'payment_method',COALESCE(v_charge->>'payment_method','diamonds')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.begin_memory_photo_generation(uuid,uuid,text,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_memory_photo_generation(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_memory_photo_generation(uuid,uuid,text,uuid,uuid[],text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_memory_photo_generation(uuid,uuid,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_memory_photo_generation(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_memory_photo_generation(uuid,uuid,text,uuid,uuid[],text,text) TO service_role;
