-- DRAFT ONLY — R2 reference-cleanup queue lifecycle acceptance.
-- Included by the disposable replay transaction; no real R2 calls or hosted data.
DO $reference_cleanup_lifecycle$
DECLARE
  v_owner uuid := pg_catalog.gen_random_uuid();
  v_other_owner uuid := pg_catalog.gen_random_uuid();
  v_success_id uuid := pg_catalog.gen_random_uuid();
  v_retry_id uuid := pg_catalog.gen_random_uuid();
  v_dead_id uuid := pg_catalog.gen_random_uuid();
  v_reclaim_id uuid := pg_catalog.gen_random_uuid();
  v_exhausted_id uuid := pg_catalog.gen_random_uuid();
  v_manual_id uuid := pg_catalog.gen_random_uuid();
  v_auth_user uuid := pg_catalog.gen_random_uuid();
  v_valid_request uuid := pg_catalog.gen_random_uuid();
  v_malformed_request uuid := pg_catalog.gen_random_uuid();
  v_external_request uuid := pg_catalog.gen_random_uuid();
  v_count integer;
  v_status text;
  v_attempt integer;
BEGIN
  -- Exercise the Auth BEFORE DELETE capture trigger with synthetic local rows.
  -- The valid owner-scoped R2 key is queued, malformed paths are quarantined,
  -- and HTTPS source URLs are excluded rather than treated as deletable objects.
  -- Disposable minimal source table: the baseline schema intentionally omits
  -- the photo-job feature migration, while this trigger only reads these columns.
  CREATE TABLE IF NOT EXISTS public.memory_photo_generation_jobs (
    request_id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    chat_type text NOT NULL,
    chat_id uuid NOT NULL,
    user_reference_path text
  );
  -- Disposable platform bootstrap intentionally models auth.users with id only.
  INSERT INTO auth.users (id) VALUES (v_auth_user);
  INSERT INTO public.memory_photo_generation_jobs
    (request_id,owner_id,chat_type,chat_id,user_reference_path)
  VALUES
    (v_valid_request,v_auth_user,'single',pg_catalog.gen_random_uuid(),v_auth_user::text||'/tmp/ref.webp'),
    (v_malformed_request,v_auth_user,'single',pg_catalog.gen_random_uuid(),'../outside/ref.webp'),
    (v_external_request,v_auth_user,'single',pg_catalog.gen_random_uuid(),'https://images.example.invalid/source.webp');
  DELETE FROM auth.users WHERE id=v_auth_user;
  IF NOT EXISTS (SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE source_request_id=v_valid_request AND status='queued'
      AND object_path=v_auth_user::text||'/tmp/ref.webp') THEN
    RAISE EXCEPTION 'valid_r2_reference_not_captured';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE source_request_id=v_malformed_request AND status='manual_review'
      AND last_error_code='reference_path_unrecognized') THEN
    RAISE EXCEPTION 'malformed_reference_not_quarantined';
  END IF;
  IF EXISTS (SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE source_request_id=v_external_request) THEN
    RAISE EXCEPTION 'external_https_reference_must_not_be_queued_for_deletion';
  END IF;

  -- Distinct owners and source IDs prove that returned work preserves ownership.
  INSERT INTO public.account_deletion_reference_cleanup_jobs
    (id,source_request_id,owner_id,object_path,status,last_error_code)
  VALUES
    (v_success_id,pg_catalog.gen_random_uuid(),v_owner,v_owner::text||'/tmp/success.webp','queued',NULL),
    (v_retry_id,pg_catalog.gen_random_uuid(),v_owner,v_owner::text||'/tmp/retry.webp','queued',NULL),
    (v_dead_id,pg_catalog.gen_random_uuid(),v_owner,v_owner::text||'/tmp/dead.webp','queued',NULL),
    (v_reclaim_id,pg_catalog.gen_random_uuid(),v_other_owner,v_other_owner::text||'/tmp/reclaim.webp','queued',NULL),
    (v_exhausted_id,pg_catalog.gen_random_uuid(),v_other_owner,v_other_owner::text||'/tmp/exhausted.webp','queued',NULL),
    (v_manual_id,pg_catalog.gen_random_uuid(),v_owner,'unrecognized/path.webp','manual_review','reference_path_unrecognized');

  UPDATE public.account_deletion_reference_cleanup_jobs
  SET attempt_count=7,lease_until=pg_catalog.clock_timestamp()+interval '3 minutes'
  WHERE id=v_dead_id;

  UPDATE public.account_deletion_reference_cleanup_jobs
  SET status='processing',attempt_count=8,
      lease_until=pg_catalog.clock_timestamp()-interval '1 second'
  WHERE id=v_exhausted_id;

  -- Claim queued jobs; quarantined paths and exhausted expired leases are not returned.
  SELECT count(*) INTO v_count
  FROM public.claim_account_deletion_reference_cleanup_jobs(50) c
  WHERE c.id IN (v_success_id,v_retry_id,v_dead_id,v_reclaim_id);
  IF v_count <> 4 THEN RAISE EXCEPTION 'expected_four_claimable_jobs_got_%',v_count; END IF;

  -- The initial claim above consumed the queue; verify the stored owner/path and
  -- processing state directly rather than attempting a second claim.
  SELECT status,attempt_count INTO v_status,v_attempt
  FROM public.account_deletion_reference_cleanup_jobs WHERE id=v_success_id;
  IF v_status <> 'processing' OR v_attempt <> 1 THEN
    RAISE EXCEPTION 'initial_claim_state_invalid';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_success_id AND owner_id=v_owner
      AND object_path=v_owner::text||'/tmp/success.webp'
  ) THEN RAISE EXCEPTION 'claimed_job_owner_or_path_changed'; END IF;

  -- Failure schedules exponential backoff; after making it due, the retry is claimable.
  IF NOT public.fail_account_deletion_reference_cleanup_job(v_retry_id,'r2_timeout') THEN
    RAISE EXCEPTION 'first_failure_not_recorded';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_retry_id AND status='retry'
      AND next_attempt_at > pg_catalog.clock_timestamp()
      AND last_error_code='r2_timeout'
  ) THEN RAISE EXCEPTION 'retry_backoff_or_error_code_missing'; END IF;
  UPDATE public.account_deletion_reference_cleanup_jobs
  SET next_attempt_at=pg_catalog.clock_timestamp()-interval '1 second'
  WHERE id=v_retry_id;
  SELECT count(*) INTO v_count
  FROM public.claim_account_deletion_reference_cleanup_jobs(50) c
  WHERE c.id=v_retry_id AND c.attempt_count=2;
  IF v_count <> 1 THEN RAISE EXCEPTION 'retry_claim_did_not_increment_attempt'; END IF;
  IF NOT public.complete_account_deletion_reference_cleanup_job(v_retry_id) THEN
    RAISE EXCEPTION 'retry_success_completion_failed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_retry_id AND status='completed' AND lease_until IS NULL
      AND completed_at IS NOT NULL AND last_error_code IS NULL
  ) THEN RAISE EXCEPTION 'completed_job_state_invalid'; END IF;

  -- Attempt eight followed by worker failure must become a dead letter.
  IF NOT public.fail_account_deletion_reference_cleanup_job(v_dead_id,'r2_permanent_failure') THEN
    RAISE EXCEPTION 'final_failure_not_recorded';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_dead_id AND status='dead_letter' AND attempt_count=8
      AND lease_until IS NULL
  ) THEN RAISE EXCEPTION 'max_attempts_did_not_dead_letter'; END IF;

  -- Simulate a worker crash: expired processing lease is reclaimed with a new attempt.
  UPDATE public.account_deletion_reference_cleanup_jobs
  SET lease_until=pg_catalog.clock_timestamp()-interval '1 second'
  WHERE id=v_reclaim_id;
  SELECT count(*) INTO v_count
  FROM public.claim_account_deletion_reference_cleanup_jobs(50) c
  WHERE c.id=v_reclaim_id AND c.attempt_count=2;
  IF v_count <> 1 THEN RAISE EXCEPTION 'expired_lease_was_not_reclaimed'; END IF;
  IF NOT public.complete_account_deletion_reference_cleanup_job(v_reclaim_id) THEN
    RAISE EXCEPTION 'reclaimed_job_completion_failed';
  END IF;

  -- A crash after the final allowed claim must be closed by the next claim cycle.
  SELECT status INTO v_status
  FROM public.account_deletion_reference_cleanup_jobs WHERE id=v_exhausted_id;
  IF v_status <> 'dead_letter' THEN RAISE EXCEPTION 'expired_final_lease_not_dead_lettered'; END IF;

  -- Malformed paths are quarantined and must never enter the claim set.
  SELECT count(*) INTO v_count
  FROM public.claim_account_deletion_reference_cleanup_jobs(50) c
  WHERE c.id=v_manual_id;
  IF v_count <> 0 OR NOT EXISTS (
    SELECT 1 FROM public.account_deletion_reference_cleanup_jobs
    WHERE id=v_manual_id AND status='manual_review'
      AND last_error_code='reference_path_unrecognized'
  ) THEN RAISE EXCEPTION 'manual_review_path_was_claimed'; END IF;

  -- Ensure no synthetic lifecycle rows leak outside this disposable transaction.
  DELETE FROM public.account_deletion_reference_cleanup_jobs
  WHERE id IN (v_success_id,v_retry_id,v_dead_id,v_reclaim_id,v_exhausted_id,v_manual_id,
    (SELECT id FROM public.account_deletion_reference_cleanup_jobs WHERE source_request_id IN
      (v_valid_request,v_malformed_request)));
END;
$reference_cleanup_lifecycle$;
