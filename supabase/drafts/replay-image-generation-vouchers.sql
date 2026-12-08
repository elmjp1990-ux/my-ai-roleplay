-- Disposable local-only behavior tests for image-generation voucher-first billing.
-- Run after the memory-photo billing and async-job migrations.
BEGIN;

DO $image_generation_voucher_replay$
DECLARE
  v_voucher_user uuid := 'a2000000-0000-4000-8000-000000000001';
  v_diamond_user uuid := 'a2000000-0000-4000-8000-000000000002';
  v_empty_user uuid := 'a2000000-0000-4000-8000-000000000003';
  v_voucher_chat uuid := 'b2000000-0000-4000-8000-000000000001';
  v_diamond_chat uuid := 'b2000000-0000-4000-8000-000000000002';
  v_empty_chat uuid := 'b2000000-0000-4000-8000-000000000003';
  v_voucher_req uuid := 'c2000000-0000-4000-8000-000000000001';
  v_success_req uuid := 'c2000000-0000-4000-8000-000000000002';
  v_diamond_req uuid := 'c2000000-0000-4000-8000-000000000003';
  v_empty_req uuid := 'c2000000-0000-4000-8000-000000000004';
  v_result jsonb;
  v_diamonds integer;
  v_vouchers integer;
  v_rows integer;
  v_status text;
  v_claimed uuid;
BEGIN
  INSERT INTO auth.users(id,aud,role,email,created_at,updated_at)
  VALUES
    (v_voucher_user,'authenticated','authenticated','image-voucher-replay-1@example.invalid',now(),now()),
    (v_diamond_user,'authenticated','authenticated','image-voucher-replay-2@example.invalid',now(),now()),
    (v_empty_user,'authenticated','authenticated','image-voucher-replay-3@example.invalid',now(),now())
  ON CONFLICT(id) DO NOTHING;

  INSERT INTO public.profiles(id,handle,nickname)
  VALUES
    (v_voucher_user,'image-voucher-one','Voucher One'),
    (v_diamond_user,'image-voucher-two','Voucher Two'),
    (v_empty_user,'image-voucher-three','Voucher Three')
  ON CONFLICT(id) DO UPDATE SET handle=EXCLUDED.handle,nickname=EXCLUDED.nickname;

  INSERT INTO public.wallet_accounts(user_id,diamonds,silver_coins,image_generation_vouchers)
  VALUES (v_voucher_user,50,0,0),(v_diamond_user,50,0,0),(v_empty_user,0,0,0)
  ON CONFLICT(user_id) DO UPDATE SET
    diamonds=EXCLUDED.diamonds,silver_coins=EXCLUDED.silver_coins,
    image_generation_vouchers=EXCLUDED.image_generation_vouchers;

  INSERT INTO public.chat_sessions(id,user_id,character_name)
  VALUES
    (v_voucher_chat,v_voucher_user,'Voucher Chat'),
    (v_diamond_chat,v_diamond_user,'Diamond Chat'),
    (v_empty_chat,v_empty_user,'Empty Wallet Chat')
  ON CONFLICT(id) DO NOTHING;

  -- Only trusted server-side issuance may add vouchers, and a repeated grant key is free.
  v_result := public.grant_image_generation_vouchers(v_voucher_user,1,'replay-seed:image-voucher-one');
  v_result := public.grant_image_generation_vouchers(v_voucher_user,1,'replay-seed:image-voucher-one');
  SELECT image_generation_vouchers INTO v_vouchers FROM public.wallet_accounts WHERE user_id=v_voucher_user;
  SELECT count(*) INTO v_rows FROM public.wallet_transactions
    WHERE user_id=v_voucher_user AND currency_type='image_generation_vouchers'
      AND biz_type='memory_photo_generation_voucher_grant'
      AND reference_id='replay-seed:image-voucher-one';
  IF v_vouchers<>1 OR v_rows<>1 OR v_result->>'replayed'<>'true' THEN
    RAISE EXCEPTION 'voucher grant was not idempotent: balance=%, grant_rows=%, result=%',v_vouchers,v_rows,v_result;
  END IF;

  -- A voucher takes priority and leaves the diamond balance untouched.
  v_result := public.enqueue_memory_photo_generation(v_voucher_user,v_voucher_req,'single',v_voucher_chat,'{}'::uuid[],'',NULL);
  SELECT diamonds,image_generation_vouchers INTO v_diamonds,v_vouchers
    FROM public.wallet_accounts WHERE user_id=v_voucher_user;
  IF v_result->>'status'<>'queued' OR v_result->>'payment_method'<>'voucher'
     OR v_diamonds<>50 OR v_vouchers<>0 THEN
    RAISE EXCEPTION 'voucher was not prioritized: result=%, diamonds=%, vouchers=%',v_result,v_diamonds,v_vouchers;
  END IF;

  -- Same request replay must not consume a second voucher.
  v_result := public.enqueue_memory_photo_generation(v_voucher_user,v_voucher_req,'single',v_voucher_chat,'{}'::uuid[],'',NULL);
  SELECT count(*) INTO v_rows FROM public.wallet_transactions
    WHERE user_id=v_voucher_user AND currency_type='image_generation_vouchers'
      AND biz_type='memory_photo_generation_voucher_charge' AND reference_id=v_voucher_req::text;
  IF v_result->>'payment_method'<>'voucher' OR v_rows<>1 THEN
    RAISE EXCEPTION 'voucher replay was not idempotent: result=%, charge_rows=%',v_result,v_rows;
  END IF;

  -- Failed generation restores the exact voucher, not diamonds, exactly once.
  PERFORM public.record_memory_photo_generation_attempt(
    v_voucher_req,0::smallint,'{"model":"test","error":"voucher-failure"}'::jsonb,false,'voucher-failure'::text
  );
  PERFORM public.record_memory_photo_generation_attempt(
    v_voucher_req,0::smallint,'{"model":"test","error":"duplicate-voucher-failure"}'::jsonb,false,'duplicate-voucher-failure'::text
  );
  SELECT diamonds,image_generation_vouchers INTO v_diamonds,v_vouchers
    FROM public.wallet_accounts WHERE user_id=v_voucher_user;
  SELECT count(*) INTO v_rows FROM public.wallet_transactions
    WHERE user_id=v_voucher_user AND currency_type='image_generation_vouchers'
      AND biz_type='memory_photo_generation_voucher_refund' AND reference_id=v_voucher_req::text;
  IF v_diamonds<>50 OR v_vouchers<>1 OR v_rows<>1 THEN
    RAISE EXCEPTION 'voucher refund did not restore the exact resource once: diamonds=%, vouchers=%, refunds=%',v_diamonds,v_vouchers,v_rows;
  END IF;

  -- A successful generation consumes a voucher permanently and settles the job.
  v_result := public.enqueue_memory_photo_generation(v_voucher_user,v_success_req,'single',v_voucher_chat,'{}'::uuid[],'',NULL);
  IF v_result->>'payment_method'<>'voucher' THEN RAISE EXCEPTION 'second voucher was not used: %',v_result; END IF;
  SELECT request_id INTO v_claimed FROM public.claim_memory_photo_generation_job();
  IF v_claimed IS DISTINCT FROM v_success_req THEN
    -- The previously failed job is terminal, so the next available claim must be the success job.
    RAISE EXCEPTION 'expected voucher success job claim, got %',v_claimed;
  END IF;
  INSERT INTO public.chat_memory_photos(id,owner_id,chat_type,session_id,storage_path)
  VALUES (v_success_req,v_voucher_user,'single',v_voucher_chat,v_voucher_user::text||'/single/'||v_voucher_chat::text||'/'||v_success_req::text||'.png');
  PERFORM public.complete_memory_photo_generation_job(v_success_req,v_success_req);
  SELECT diamonds,image_generation_vouchers INTO v_diamonds,v_vouchers
    FROM public.wallet_accounts WHERE user_id=v_voucher_user;
  SELECT status INTO v_status FROM public.memory_photo_generation_charges
    WHERE owner_id=v_voucher_user AND request_id=v_success_req;
  IF v_status<>'generated' OR v_diamonds<>50 OR v_vouchers<>0 THEN
    RAISE EXCEPTION 'successful voucher job settled incorrectly: charge=%, diamonds=%, vouchers=%',v_status,v_diamonds,v_vouchers;
  END IF;

  -- No voucher falls back to the existing 20-diamond charge and refunds diamonds.
  v_result := public.enqueue_memory_photo_generation(v_diamond_user,v_diamond_req,'single',v_diamond_chat,'{}'::uuid[],'',NULL);
  SELECT diamonds,image_generation_vouchers INTO v_diamonds,v_vouchers
    FROM public.wallet_accounts WHERE user_id=v_diamond_user;
  IF v_result->>'payment_method'<>'diamonds' OR v_diamonds<>30 OR v_vouchers<>0 THEN
    RAISE EXCEPTION 'diamond fallback failed: result=%, diamonds=%, vouchers=%',v_result,v_diamonds,v_vouchers;
  END IF;
  PERFORM public.record_memory_photo_generation_attempt(
    v_diamond_req,0::smallint,'{"model":"test","error":"diamond-failure"}'::jsonb,false,'diamond-failure'::text
  );
  SELECT diamonds,image_generation_vouchers INTO v_diamonds,v_vouchers
    FROM public.wallet_accounts WHERE user_id=v_diamond_user;
  IF v_diamonds<>50 OR v_vouchers<>0 THEN
    RAISE EXCEPTION 'diamond refund changed the wrong resource: diamonds=%, vouchers=%',v_diamonds,v_vouchers;
  END IF;

  -- No voucher and insufficient diamonds must reject without leaving a charge or job.
  BEGIN
    PERFORM public.enqueue_memory_photo_generation(v_empty_user,v_empty_req,'single',v_empty_chat,'{}'::uuid[],'',NULL);
    RAISE EXCEPTION 'empty wallet was allowed to generate a photo';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.memory_photo_generation_charges WHERE request_id=v_empty_req)
     OR EXISTS (SELECT 1 FROM public.memory_photo_generation_jobs WHERE request_id=v_empty_req) THEN
    RAISE EXCEPTION 'insufficient-wallet request left a partial charge or job';
  END IF;

  IF pg_catalog.to_regprocedure('public.get_my_image_generation_voucher_balance()') IS NULL THEN
    RAISE EXCEPTION 'authenticated voucher balance RPC is missing';
  END IF;
END
$image_generation_voucher_replay$;

ROLLBACK;
