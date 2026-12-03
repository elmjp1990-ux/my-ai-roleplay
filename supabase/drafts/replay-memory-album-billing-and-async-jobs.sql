-- Disposable local-only replay for PR #293 billing and durable async jobs.
-- Apply the two migrations first, then run this file with psql -v ON_ERROR_STOP=1.
BEGIN;

DO $memory_album_replay$
DECLARE
  v_user uuid := 'a1000000-0000-4000-8000-000000000001';
  v_other_user uuid := 'a1000000-0000-4000-8000-000000000002';
  v_chat uuid := 'b1000000-0000-4000-8000-000000000001';
  v_other_chat uuid := 'b1000000-0000-4000-8000-000000000002';
  v_group uuid := 'b1000000-0000-4000-8000-000000000003';
  v_req1 uuid := 'c1000000-0000-4000-8000-000000000001';
  v_req2 uuid := 'c1000000-0000-4000-8000-000000000002';
  v_req3 uuid := 'c1000000-0000-4000-8000-000000000003';
  v_req4 uuid := 'c1000000-0000-4000-8000-000000000004';
  v_req5 uuid := 'c1000000-0000-4000-8000-000000000005';
  v_result jsonb;
  v_balance integer;
  v_charge_status text;
  v_job_status text;
  v_claimed uuid;
  v_refunds integer;
BEGIN
  INSERT INTO auth.users(id,aud,role,email,created_at,updated_at)
  VALUES
    (v_user,'authenticated','authenticated','memory-album-replay-1@example.invalid',now(),now()),
    (v_other_user,'authenticated','authenticated','memory-album-replay-2@example.invalid',now(),now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles(id,handle,nickname)
  VALUES (v_user,'memory-replay-one','Replay One'),(v_other_user,'memory-replay-two','Replay Two')
  ON CONFLICT (id) DO UPDATE SET handle=EXCLUDED.handle,nickname=EXCLUDED.nickname;

  INSERT INTO public.wallet_accounts(user_id,diamonds)
  VALUES (v_user,100),(v_other_user,100)
  ON CONFLICT (user_id) DO UPDATE SET diamonds=EXCLUDED.diamonds;

  INSERT INTO public.chat_sessions(id,user_id,character_name)
  VALUES (v_chat,v_user,'Replay Character'),(v_other_chat,v_other_user,'Other Replay Character')
  ON CONFLICT (id) DO NOTHING;

  -- First reservation: exactly 20 diamonds, and replaying the same request is free.
  v_result := public.enqueue_memory_photo_generation(v_user,v_req1,'single',v_chat,'{}'::uuid[],'',NULL);
  IF v_result->>'status' <> 'queued' THEN RAISE EXCEPTION 'first job was not queued: %',v_result; END IF;
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  IF v_balance <> 80 THEN RAISE EXCEPTION 'first reservation should cost 20; balance=%',v_balance; END IF;

  v_result := public.enqueue_memory_photo_generation(v_user,v_req1,'single',v_chat,'{}'::uuid[],'',NULL);
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  IF v_result->>'status' <> 'queued' OR v_balance <> 80 THEN
    RAISE EXCEPTION 'same-request replay charged twice or lost job: result=%, balance=%',v_result,v_balance;
  END IF;

  -- An old charge with a recently updated queued job is still active and must not be refunded.
  UPDATE public.memory_photo_generation_charges SET created_at=now()-interval '20 minutes'
  WHERE owner_id=v_user AND request_id=v_req1;
  v_result := public.enqueue_memory_photo_generation(v_user,v_req2,'single',v_chat,'{}'::uuid[],'',NULL);
  SELECT status INTO v_charge_status FROM public.memory_photo_generation_charges
  WHERE owner_id=v_user AND request_id=v_req1;
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  IF v_charge_status <> 'charged' OR v_balance <> 60 THEN
    RAISE EXCEPTION 'fresh queued job was incorrectly refunded: charge=%, balance=%',v_charge_status,v_balance;
  END IF;

  -- Simulate an expired processing lease instead of backdating updated_at.
  -- The table's updated_at trigger intentionally refreshes that column on UPDATE,
  -- while the expiry function has a separate lease-based crash-recovery condition.
  UPDATE public.memory_photo_generation_jobs
    SET status='processing',
        lease_started_at=now()-interval '5 minutes',
        worker_claim_count=3
  WHERE request_id=v_req1;
  UPDATE public.memory_photo_generation_charges SET created_at=now()-interval '16 minutes'
  WHERE owner_id=v_user AND request_id=v_req1;
  IF public.expire_stale_memory_photo_generation_jobs(v_user,v_req1) <> 1 THEN
    RAISE EXCEPTION 'expired processing lease was not recovered before the next reservation';
  END IF;
  v_result := public.enqueue_memory_photo_generation(v_user,v_req3,'single',v_chat,'{}'::uuid[],'',NULL);
  SELECT status INTO v_charge_status FROM public.memory_photo_generation_charges
  WHERE owner_id=v_user AND request_id=v_req1;
  SELECT status INTO v_job_status FROM public.memory_photo_generation_jobs WHERE request_id=v_req1;
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  IF v_charge_status <> 'refunded' OR v_job_status <> 'failed' OR v_balance <> 60 THEN
    RAISE EXCEPTION 'stalled job was not atomically failed/refunded: charge=%, job=%, balance=%',
      v_charge_status,v_job_status,v_balance;
  END IF;

  -- Replaying an existing job returns its durable state without calling billing again.
  v_result := public.enqueue_memory_photo_generation(v_user,v_req2,'single',v_chat,'{}'::uuid[],'',NULL);
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  IF v_result->>'status' <> 'queued' OR v_balance <> 60 THEN
    RAISE EXCEPTION 'existing job replay changed state or balance: result=%, balance=%',v_result,v_balance;
  END IF;

  -- A globally reused request ID cannot create a second owner's charge.
  BEGIN
    PERFORM public.enqueue_memory_photo_generation(v_other_user,v_req2,'single',v_other_chat,'{}'::uuid[],'',NULL);
    RAISE EXCEPTION 'cross-owner request ID collision was accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_other_user;
  IF v_balance <> 100 THEN RAISE EXCEPTION 'cross-owner key collision changed the other wallet: %',v_balance; END IF;

  -- Final failure refunds exactly once, even if the worker reports the same terminal result again.
  PERFORM public.record_memory_photo_generation_attempt(
    v_req2,0::smallint,'{"model":"test-primary","error":"synthetic-final-failure"}'::jsonb,false,'synthetic-final-failure'::text
  );
  PERFORM public.record_memory_photo_generation_attempt(
    v_req2,0::smallint,'{"model":"test-primary","error":"duplicate-terminal-report"}'::jsonb,false,'duplicate-terminal-report'::text
  );
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  SELECT count(*) INTO v_refunds FROM public.wallet_transactions
  WHERE user_id=v_user AND biz_type='memory_photo_generation_refund' AND reference_id=v_req2::text;
  IF v_balance <> 80 OR v_refunds <> 1 THEN
    RAISE EXCEPTION 'final failure must refund once: balance=%, refund_rows=%',v_balance,v_refunds;
  END IF;

  -- Success settles the held reservation and a repeated enqueue returns "succeeded".
  SELECT request_id INTO v_claimed FROM public.claim_memory_photo_generation_job();
  IF v_claimed IS DISTINCT FROM v_req3 THEN RAISE EXCEPTION 'expected to claim third job, got %',v_claimed; END IF;
  INSERT INTO public.chat_memory_photos(id,owner_id,chat_type,session_id,storage_path)
  VALUES (v_req3,v_user,'single',v_chat,v_user::text||'/single/'||v_chat::text||'/'||v_req3::text||'.png');
  PERFORM public.complete_memory_photo_generation_job(v_req3,v_req3);
  SELECT status INTO v_job_status FROM public.memory_photo_generation_jobs WHERE request_id=v_req3;
  SELECT status INTO v_charge_status FROM public.memory_photo_generation_charges WHERE owner_id=v_user AND request_id=v_req3;
  IF v_job_status <> 'succeeded' OR v_charge_status <> 'generated' THEN
    RAISE EXCEPTION 'success did not settle atomically: job=%, charge=%',v_job_status,v_charge_status;
  END IF;
  v_result := public.enqueue_memory_photo_generation(v_user,v_req3,'single',v_chat,'{}'::uuid[],'',NULL);
  IF v_result->>'status' <> 'succeeded' THEN RAISE EXCEPTION 'successful replay returned wrong state: %',v_result; END IF;

  -- Group chats use the same one-time billing reservation and durable queue.
  INSERT INTO public.chat_groups(id,owner_id,name,scene_mode)
  VALUES (v_group,v_user,'Replay Group','shared');
  v_result := public.enqueue_memory_photo_generation(v_user,v_req4,'group',v_group,'{}'::uuid[],'',NULL);
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  IF v_result->>'status' <> 'queued' OR v_balance <> 60 THEN
    RAISE EXCEPTION 'group job did not enqueue with exactly one 20-diamond reservation: result=%, balance=%',v_result,v_balance;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.memory_photo_generation_jobs WHERE request_id=v_req4 AND chat_type='group' AND chat_id=v_group) THEN
    RAISE EXCEPTION 'group job chat scope was not preserved';
  END IF;

  -- Repeated worker crashes must not refresh the lease forever and strand the reservation.
  SELECT request_id INTO v_claimed FROM public.claim_memory_photo_generation_job();
  IF v_claimed IS DISTINCT FROM v_req4 THEN RAISE EXCEPTION 'expected first group worker claim, got %',v_claimed; END IF;
  UPDATE public.memory_photo_generation_jobs
    SET lease_started_at=now()-interval '5 minutes',updated_at=now()-interval '5 minutes'
    WHERE request_id=v_req4;
  SELECT request_id INTO v_claimed FROM public.claim_memory_photo_generation_job();
  IF v_claimed IS DISTINCT FROM v_req4 THEN RAISE EXCEPTION 'expected second group worker claim, got %',v_claimed; END IF;
  UPDATE public.memory_photo_generation_jobs
    SET lease_started_at=now()-interval '5 minutes',updated_at=now()-interval '5 minutes'
    WHERE request_id=v_req4;
  SELECT request_id INTO v_claimed FROM public.claim_memory_photo_generation_job();
  IF v_claimed IS DISTINCT FROM v_req4 THEN RAISE EXCEPTION 'expected third group worker claim, got %',v_claimed; END IF;
  UPDATE public.memory_photo_generation_jobs
    SET lease_started_at=now()-interval '5 minutes',updated_at=now()-interval '5 minutes'
    WHERE request_id=v_req4;
  SELECT request_id INTO v_claimed FROM public.claim_memory_photo_generation_job();
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  SELECT status INTO v_job_status FROM public.memory_photo_generation_jobs WHERE request_id=v_req4;
  SELECT status INTO v_charge_status FROM public.memory_photo_generation_charges WHERE owner_id=v_user AND request_id=v_req4;
  SELECT count(*) INTO v_refunds FROM public.wallet_transactions
    WHERE user_id=v_user AND biz_type='memory_photo_generation_refund' AND reference_id=v_req4::text;
  IF v_claimed IS NOT NULL OR v_job_status <> 'failed' OR v_charge_status <> 'refunded'
     OR v_balance <> 80 OR v_refunds <> 1 THEN
    RAISE EXCEPTION 'repeated worker crashes did not terminate/refund once: next_claim=%, job=%, charge=%, balance=%, refunds=%',
      v_claimed,v_job_status,v_charge_status,v_balance,v_refunds;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.memory_photo_generation_jobs
      WHERE request_id=v_req4 AND error_code='generation_worker_crash_limit') THEN
    RAISE EXCEPTION 'worker crash limit diagnostic was not recorded';
  END IF;

  -- Status polling independently expires a silent processing lease if the scheduled worker is offline.
  v_result := public.enqueue_memory_photo_generation(v_user,v_req5,'group',v_group,'{}'::uuid[],'',NULL);
  UPDATE public.memory_photo_generation_jobs
    SET status='processing',
        lease_started_at=now()-interval '5 minutes',
        worker_claim_count=3
  WHERE request_id=v_req5;
  UPDATE public.memory_photo_generation_charges SET created_at=now()-interval '16 minutes'
  WHERE owner_id=v_user AND request_id=v_req5;
  v_result := public.get_memory_photo_generation_job(v_user,v_req5);
  SELECT diamonds INTO v_balance FROM public.wallet_accounts WHERE user_id=v_user;
  SELECT status INTO v_job_status FROM public.memory_photo_generation_jobs WHERE request_id=v_req5;
  SELECT status INTO v_charge_status FROM public.memory_photo_generation_charges WHERE owner_id=v_user AND request_id=v_req5;
  IF v_result->>'status' <> 'failed' OR v_job_status <> 'failed' OR v_charge_status <> 'refunded' OR v_balance <> 80 THEN
    RAISE EXCEPTION 'status poll did not recover stalled group job: result=%, job=%, charge=%, balance=%',
      v_result,v_job_status,v_charge_status,v_balance;
  END IF;
END
$memory_album_replay$;

ROLLBACK;
