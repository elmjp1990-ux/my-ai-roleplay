-- Rollback-only Auth cascade and durable R2 reference cleanup behavior test.
BEGIN;

INSERT INTO auth.users(id) VALUES ('10000000-0000-4000-8000-000000000037');
INSERT INTO public.memory_photo_generation_jobs(
  request_id,owner_id,chat_type,chat_id,user_reference_path,status
) VALUES
  ('60000000-0000-4000-8000-000000000039','10000000-0000-4000-8000-000000000037',
   'single','50000000-0000-4000-8000-000000000037',
   '10000000-0000-4000-8000-000000000037/tmp/reference-1.webp','processing'),
  ('60000000-0000-4000-8000-000000000040','10000000-0000-4000-8000-000000000037',
   'single','50000000-0000-4000-8000-000000000037',
   '10000000-0000-4000-8000-000000000037/avatar/reference.webp','queued');

DELETE FROM auth.users WHERE id='10000000-0000-4000-8000-000000000037';

DO $test$
DECLARE
  v_valid_status text;
  v_invalid_status text;
  v_claim_count integer;
  v_claim_id uuid;
  v_completed boolean;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.memory_photo_generation_jobs
    WHERE owner_id='10000000-0000-4000-8000-000000000037'
  ) THEN
    RAISE EXCEPTION 'auth_cascade_did_not_remove_generation_jobs';
  END IF;

  SELECT status INTO v_valid_status
  FROM public.account_deletion_reference_cleanup_jobs
  WHERE source_request_id='60000000-0000-4000-8000-000000000039';
  SELECT status INTO v_invalid_status
  FROM public.account_deletion_reference_cleanup_jobs
  WHERE source_request_id='60000000-0000-4000-8000-000000000040';

  IF v_valid_status <> 'queued' THEN
    RAISE EXCEPTION 'valid_owner_tmp_path_not_queued';
  END IF;
  IF v_invalid_status <> 'manual_review' THEN
    RAISE EXCEPTION 'unrecognized_path_not_quarantined';
  END IF;

  SELECT count(*)::integer, (array_agg(id))[1] INTO v_claim_count,v_claim_id
  FROM public.claim_account_deletion_reference_cleanup_jobs(10);
  IF v_claim_count <> 1 OR v_claim_id IS NULL THEN
    RAISE EXCEPTION 'claim_must_return_only_the_valid_r2_temp_path';
  END IF;

  IF NOT public.fail_account_deletion_reference_cleanup_job(v_claim_id,'synthetic_r2_failure') THEN
    RAISE EXCEPTION 'reference_cleanup_failure_transition_failed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_claim_id AND status='retry' AND attempt_count=1
  ) THEN
    RAISE EXCEPTION 'reference_cleanup_failure_not_retriable';
  END IF;

  UPDATE public.account_deletion_reference_cleanup_jobs
  SET next_attempt_at=now()
  WHERE id=v_claim_id;
  SELECT id INTO v_claim_id
  FROM public.claim_account_deletion_reference_cleanup_jobs(10)
  LIMIT 1;
  IF v_claim_id IS NULL THEN
    RAISE EXCEPTION 'reference_cleanup_retry_not_claimable';
  END IF;

  v_completed := public.complete_account_deletion_reference_cleanup_job(v_claim_id);
  IF v_completed IS DISTINCT FROM true OR NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_claim_id AND status='completed' AND lease_until IS NULL
  ) THEN
    RAISE EXCEPTION 'reference_cleanup_completion_not_durable';
  END IF;
  INSERT INTO public.account_deletion_reference_cleanup_jobs(
    source_request_id,owner_id,object_path,status,attempt_count,lease_until
  ) VALUES (
    '60000000-0000-4000-8000-000000000041',
    '10000000-0000-4000-8000-000000000037',
    '10000000-0000-4000-8000-000000000037/tmp/crashed-final-attempt.webp',
    'processing',8,now()-interval '1 second'
  );

  PERFORM * FROM public.claim_account_deletion_reference_cleanup_jobs(10);
  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE source_request_id='60000000-0000-4000-8000-000000000041'
      AND status='dead_letter' AND lease_until IS NULL
      AND last_error_code='reference_cleanup_lease_exhausted'
  ) THEN
    RAISE EXCEPTION 'expired_final_cleanup_lease_not_dead_lettered';
  END IF;
END;
$test$;

ROLLBACK;
