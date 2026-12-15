-- Rollback-only Auth cascade, durable R2 reference cleanup, retry and lease-fencing behavior.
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
   '10000000-0000-4000-8000-000000000037/avatar/reference.webp','queued'),
  ('60000000-0000-4000-8000-000000000042','10000000-0000-4000-8000-000000000037',
   'single','50000000-0000-4000-8000-000000000037',
   'https://example.invalid/source.webp','queued');

DELETE FROM auth.users WHERE id='10000000-0000-4000-8000-000000000037';

DO $test$
DECLARE
  v_valid_status text;
  v_invalid_status text;
  v_claim record;
  v_reclaimed record;
  v_completed boolean;
  v_failed boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM public.memory_photo_generation_jobs
    WHERE owner_id='10000000-0000-4000-8000-000000000037') THEN
    RAISE EXCEPTION 'auth_cascade_did_not_remove_generation_jobs';
  END IF;

  SELECT status INTO v_valid_status FROM public.account_deletion_reference_cleanup_jobs
  WHERE source_request_id='60000000-0000-4000-8000-000000000039';
  SELECT status INTO v_invalid_status FROM public.account_deletion_reference_cleanup_jobs
  WHERE source_request_id='60000000-0000-4000-8000-000000000040';

  IF v_valid_status <> 'queued' THEN RAISE EXCEPTION 'valid_owner_tmp_path_not_queued'; END IF;
  IF v_invalid_status <> 'manual_review' THEN RAISE EXCEPTION 'unrecognized_path_not_quarantined'; END IF;
  IF EXISTS (SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE source_request_id='60000000-0000-4000-8000-000000000042') THEN
    RAISE EXCEPTION 'external_https_reference_must_not_be_queued';
  END IF;

  SELECT * INTO v_claim FROM public.claim_account_deletion_reference_cleanup_jobs(10);
  IF v_claim.id IS NULL OR v_claim.lease_token IS NULL OR v_claim.lease_generation <> 1 THEN
    RAISE EXCEPTION 'claim_must_return_first_fenced_lease';
  END IF;

  -- Legacy unfenced RPC overloads must fail closed for old worker versions.
  IF public.complete_account_deletion_reference_cleanup_job(v_claim.id) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'legacy_unfenced_completion_must_be_rejected';
  END IF;
  IF public.fail_account_deletion_reference_cleanup_job(v_claim.id,'legacy_unfenced_failure') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'legacy_unfenced_failure_must_be_rejected';
  END IF;

  v_failed := public.fail_account_deletion_reference_cleanup_job(
    v_claim.id,v_claim.lease_token,v_claim.lease_generation,'synthetic_r2_failure'
  );
  IF v_failed IS DISTINCT FROM true OR NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_claim.id AND status='retry' AND attempt_count=1
      AND lease_until IS NULL AND lease_token IS NULL
  ) THEN RAISE EXCEPTION 'reference_cleanup_failure_not_retriable'; END IF;

  UPDATE public.account_deletion_reference_cleanup_jobs SET next_attempt_at=now() WHERE id=v_claim.id;
  SELECT * INTO v_reclaimed FROM public.claim_account_deletion_reference_cleanup_jobs(10);
  IF v_reclaimed.id IS DISTINCT FROM v_claim.id
     OR v_reclaimed.lease_generation <> v_claim.lease_generation + 1
     OR v_reclaimed.lease_token IS NULL OR v_reclaimed.lease_token = v_claim.lease_token THEN
    RAISE EXCEPTION 'retry_must_issue_new_fencing_credentials';
  END IF;

  IF public.complete_account_deletion_reference_cleanup_job(
    v_reclaimed.id,v_claim.lease_token,v_claim.lease_generation
  ) IS DISTINCT FROM false THEN RAISE EXCEPTION 'stale_worker_completed_reclaimed_job'; END IF;
  IF public.fail_account_deletion_reference_cleanup_job(
    v_reclaimed.id,v_claim.lease_token,v_claim.lease_generation,'stale_failure'
  ) IS DISTINCT FROM false THEN RAISE EXCEPTION 'stale_worker_mutated_reclaimed_job'; END IF;

  UPDATE public.account_deletion_reference_cleanup_jobs
  SET lease_until=now()-interval '1 second' WHERE id=v_reclaimed.id;
  IF public.complete_account_deletion_reference_cleanup_job(
    v_reclaimed.id,v_reclaimed.lease_token,v_reclaimed.lease_generation
  ) IS DISTINCT FROM false THEN RAISE EXCEPTION 'expired_worker_completed_job'; END IF;

  SELECT * INTO v_claim FROM public.claim_account_deletion_reference_cleanup_jobs(10);
  IF v_claim.id IS DISTINCT FROM v_reclaimed.id
     OR v_claim.lease_generation <> v_reclaimed.lease_generation + 1 THEN
    RAISE EXCEPTION 'expired_lease_was_not_reclaimed_with_new_generation';
  END IF;
  v_completed := public.complete_account_deletion_reference_cleanup_job(
    v_claim.id,v_claim.lease_token,v_claim.lease_generation
  );
  IF v_completed IS DISTINCT FROM true OR NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_claim.id AND status='completed' AND lease_until IS NULL
      AND lease_token IS NULL AND completed_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'reference_cleanup_completion_not_durable'; END IF;

  INSERT INTO public.account_deletion_reference_cleanup_jobs(
    source_request_id,owner_id,object_path,status,attempt_count,lease_until,lease_token,lease_generation
  ) VALUES (
    '60000000-0000-4000-8000-000000000041',
    '10000000-0000-4000-8000-000000000037',
    '10000000-0000-4000-8000-000000000037/tmp/crashed-final-attempt.webp',
    'processing',8,now()-interval '1 second',gen_random_uuid(),8
  );
  PERFORM * FROM public.claim_account_deletion_reference_cleanup_jobs(10);
  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE source_request_id='60000000-0000-4000-8000-000000000041'
      AND status='dead_letter' AND lease_until IS NULL AND lease_token IS NULL
      AND last_error_code='reference_cleanup_lease_exhausted'
  ) THEN RAISE EXCEPTION 'expired_final_cleanup_lease_not_dead_lettered'; END IF;

  INSERT INTO public.account_deletion_reference_cleanup_jobs(
    source_request_id,owner_id,object_path,status,attempt_count,lease_until,lease_token,lease_generation
  ) VALUES (
    '60000000-0000-4000-8000-000000000043',
    '10000000-0000-4000-8000-000000000037',
    '10000000-0000-4000-8000-000000000037/tmp/final-failure.webp',
    'processing',8,now()+interval '2 minutes',gen_random_uuid(),8
  );
  SELECT id,lease_token,lease_generation INTO v_claim
  FROM public.account_deletion_reference_cleanup_jobs
  WHERE source_request_id='60000000-0000-4000-8000-000000000043';
  v_failed := public.fail_account_deletion_reference_cleanup_job(
    v_claim.id,v_claim.lease_token,v_claim.lease_generation,'synthetic_final_failure'
  );
  IF v_failed IS DISTINCT FROM true OR NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_claim.id AND status='dead_letter' AND lease_until IS NULL AND lease_token IS NULL
  ) THEN RAISE EXCEPTION 'max_attempts_did_not_dead_letter'; END IF;
END;
$test$;

ROLLBACK;
