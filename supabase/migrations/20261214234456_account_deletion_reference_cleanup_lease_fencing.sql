-- Fence stale memory-album workers after R2 reference-cleanup lease reclaim.
-- The existing queue is service-only; this migration adds per-claim credentials.
ALTER TABLE public.account_deletion_reference_cleanup_jobs
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS lease_generation bigint NOT NULL DEFAULT 0
    CHECK (lease_generation >= 0);

-- Preserve any in-flight work while upgrading from the unfenced lease format.
UPDATE public.account_deletion_reference_cleanup_jobs
SET lease_token=pg_catalog.gen_random_uuid(),
    lease_generation=greatest(lease_generation,1)
WHERE status='processing' AND lease_token IS NULL;

ALTER TABLE public.account_deletion_reference_cleanup_jobs
  DROP CONSTRAINT IF EXISTS account_deletion_reference_cleanup_lease_check;
ALTER TABLE public.account_deletion_reference_cleanup_jobs
  ADD CONSTRAINT account_deletion_reference_cleanup_lease_check
  CHECK (status <> 'processing' OR (lease_until IS NOT NULL AND lease_token IS NOT NULL));

COMMENT ON COLUMN public.account_deletion_reference_cleanup_jobs.lease_token IS
  'Per-claim unguessable fencing credential; rotated on every claim/reclaim.';
COMMENT ON COLUMN public.account_deletion_reference_cleanup_jobs.lease_generation IS
  'Monotonic per-job generation; stale workers cannot acknowledge a newer lease.';

-- PostgreSQL cannot change a function's TABLE return type with CREATE OR REPLACE.
DROP FUNCTION public.claim_account_deletion_reference_cleanup_jobs(integer);
CREATE FUNCTION public.claim_account_deletion_reference_cleanup_jobs(p_limit integer DEFAULT 10)
RETURNS TABLE(
  id uuid, owner_id uuid, object_path text, attempt_count integer,
  lease_token uuid, lease_generation bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'invalid_reference_cleanup_limit' USING ERRCODE='22023';
  END IF;

  UPDATE public.account_deletion_reference_cleanup_jobs AS cleanup_job
  SET status='dead_letter',lease_until=NULL,lease_token=NULL,
      last_error_code='reference_cleanup_lease_exhausted',
      updated_at=pg_catalog.clock_timestamp()
  WHERE cleanup_job.status='processing'
    AND cleanup_job.lease_until < pg_catalog.clock_timestamp()
    AND cleanup_job.attempt_count >= 8;

  RETURN QUERY
  WITH candidates AS (
    SELECT j.id
    FROM public.account_deletion_reference_cleanup_jobs AS j
    WHERE j.status IN ('queued','retry','processing')
      AND j.next_attempt_at <= pg_catalog.clock_timestamp()
      AND (j.status <> 'processing' OR j.lease_until < pg_catalog.clock_timestamp())
      AND j.attempt_count < 8
    ORDER BY j.next_attempt_at,j.created_at,j.id
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.account_deletion_reference_cleanup_jobs AS j
  SET status='processing',
      attempt_count=j.attempt_count+1,
      next_attempt_at=pg_catalog.clock_timestamp(),
      lease_until=pg_catalog.clock_timestamp()+interval '3 minutes',
      lease_token=pg_catalog.gen_random_uuid(),
      lease_generation=j.lease_generation+1,
      updated_at=pg_catalog.clock_timestamp()
  FROM candidates AS c
  WHERE j.id=c.id
  RETURNING j.id,j.owner_id,j.object_path,j.attempt_count,j.lease_token,j.lease_generation;
END;
$function$;

-- Legacy signatures remain as fail-closed no-ops during staggered Edge Function rollout.
-- The updated memory-album-worker must use the token+generation overloads below.
CREATE OR REPLACE FUNCTION public.complete_account_deletion_reference_cleanup_job(p_job_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT false;
$function$;

CREATE OR REPLACE FUNCTION public.fail_account_deletion_reference_cleanup_job(p_job_id uuid,p_error_code text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT false;
$function$;

CREATE OR REPLACE FUNCTION public.complete_account_deletion_reference_cleanup_job(
  p_job_id uuid,p_lease_token uuid,p_lease_generation bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.account_deletion_reference_cleanup_jobs
  SET status='completed',lease_until=NULL,lease_token=NULL,
      completed_at=pg_catalog.clock_timestamp(),
      updated_at=pg_catalog.clock_timestamp(),last_error_code=NULL
  WHERE id=p_job_id AND status='processing'
    AND lease_token=p_lease_token AND lease_generation=p_lease_generation
    AND lease_until>pg_catalog.clock_timestamp();
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fail_account_deletion_reference_cleanup_job(
  p_job_id uuid,p_lease_token uuid,p_lease_generation bigint,p_error_code text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE v_attempt integer;
BEGIN
  SELECT attempt_count INTO v_attempt
  FROM public.account_deletion_reference_cleanup_jobs
  WHERE id=p_job_id AND status='processing'
    AND lease_token=p_lease_token AND lease_generation=p_lease_generation
    AND lease_until>pg_catalog.clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.account_deletion_reference_cleanup_jobs
  SET status=CASE WHEN v_attempt >= 8 THEN 'dead_letter' ELSE 'retry' END,
      next_attempt_at=pg_catalog.clock_timestamp()
        + make_interval(secs => least(3600,30 * (2 ^ greatest(v_attempt-1,0))::integer)),
      lease_until=NULL,lease_token=NULL,
      last_error_code=left(regexp_replace(coalesce(p_error_code,'r2_delete_failed'),'[^a-zA-Z0-9:_-]','','g'),100),
      updated_at=pg_catalog.clock_timestamp()
  WHERE id=p_job_id;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_account_deletion_reference_cleanup_jobs(integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_account_deletion_reference_cleanup_job(uuid,uuid,bigint)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_account_deletion_reference_cleanup_job(uuid,uuid,bigint,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_account_deletion_reference_cleanup_jobs(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_account_deletion_reference_cleanup_job(uuid,uuid,bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_account_deletion_reference_cleanup_job(uuid,uuid,bigint,text) TO service_role;

COMMENT ON FUNCTION public.complete_account_deletion_reference_cleanup_job(uuid) IS
  'Deprecated fail-closed compatibility overload. Use the lease-token and generation overload.';
COMMENT ON FUNCTION public.fail_account_deletion_reference_cleanup_job(uuid,text) IS
  'Deprecated fail-closed compatibility overload. Use the lease-token and generation overload.';
