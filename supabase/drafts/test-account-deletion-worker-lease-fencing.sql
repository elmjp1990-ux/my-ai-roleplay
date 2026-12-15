-- DRAFT ONLY — executable lease fencing behavior assertions.
-- Runs inside replay-account-deletion-release-migration.sql's disposable transaction.
-- No Auth users or hosted data are created or modified.
DO $lease_fencing$
DECLARE
  v_user_id uuid := pg_catalog.gen_random_uuid();
  v_old_token uuid := pg_catalog.gen_random_uuid();
  v_new_token uuid := pg_catalog.gen_random_uuid();
  v_batch_id uuid := pg_catalog.gen_random_uuid();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_renewed boolean;
  v_finalized boolean;
  v_failure_recorded boolean;
BEGIN
  -- The lease intentionally has no Auth/request FK: this synthetic identity is safe.
  INSERT INTO public.account_deletion_work_leases (
    target_user_id, requested_at, scheduled_for, lease_token,
    lease_generation, lease_expires_at, lease_status
  ) VALUES (
    v_user_id, v_now, v_now, v_old_token, 4,
    v_now + interval '10 minutes', 'claimed'
  );

  -- Simulate expiry followed by a new worker reclaim. The new token and generation
  -- fence every delayed operation issued by the previous worker.
  UPDATE public.account_deletion_work_leases
  SET lease_token = v_new_token,
      lease_generation = 5,
      lease_expires_at = pg_catalog.clock_timestamp() + interval '10 minutes',
      updated_at = pg_catalog.clock_timestamp()
  WHERE target_user_id = v_user_id;

  v_renewed := public.renew_account_deletion_lease(v_user_id, v_old_token, 4);
  IF v_renewed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'stale_worker_must_not_renew_reclaimed_lease';
  END IF;

  BEGIN
    v_finalized := public.finalize_account_deletion_leased(v_user_id, v_batch_id, v_old_token, 4);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'account_deletion_lease_lost' THEN RAISE; END IF;
    v_finalized := false;
  END;
  IF v_finalized IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'stale_worker_must_not_finalize_reclaimed_lease';
  END IF;

  BEGIN
    v_failure_recorded := public.record_account_deletion_failure_leased(
      v_user_id, v_batch_id, v_old_token, 4, 'stale_worker_failure'
    );
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'account_deletion_lease_lost' THEN RAISE; END IF;
    v_failure_recorded := false;
  END;
  IF v_failure_recorded IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'stale_worker_must_not_record_failure_for_reclaimed_lease';
  END IF;

  v_renewed := public.renew_account_deletion_lease(v_user_id, v_new_token, 5);
  IF v_renewed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'current_worker_must_renew_its_lease';
  END IF;

  -- Even a matching token/generation is rejected once the lease has expired.
  UPDATE public.account_deletion_work_leases
  SET lease_expires_at = pg_catalog.clock_timestamp() - interval '1 second'
  WHERE target_user_id = v_user_id;

  v_renewed := public.renew_account_deletion_lease(v_user_id, v_new_token, 5);
  IF v_renewed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'expired_worker_must_not_renew_lease';
  END IF;

  BEGIN
    v_finalized := public.finalize_account_deletion_leased(v_user_id, v_batch_id, v_new_token, 5);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'account_deletion_lease_lost' THEN RAISE; END IF;
    v_finalized := false;
  END;
  IF v_finalized IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'expired_worker_must_not_finalize_lease';
  END IF;

  BEGIN
    v_failure_recorded := public.record_account_deletion_failure_leased(
      v_user_id, v_batch_id, v_new_token, 5, 'expired_worker_failure'
    );
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'account_deletion_lease_lost' THEN RAISE; END IF;
    v_failure_recorded := false;
  END;
  IF v_failure_recorded IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'expired_worker_must_not_record_failure';
  END IF;

  DELETE FROM public.account_deletion_work_leases WHERE target_user_id = v_user_id;
END;
$lease_fencing$;
