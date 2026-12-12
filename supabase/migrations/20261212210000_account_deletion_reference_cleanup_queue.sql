-- Preserve temporary R2 reference keys before Auth cascades generation jobs.
-- This queue is intentionally independent of auth.users and chat parents.
CREATE TABLE IF NOT EXISTS public.account_deletion_reference_cleanup_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_request_id uuid NOT NULL UNIQUE,
  owner_id uuid NOT NULL,
  object_path text NOT NULL CHECK (char_length(object_path) BETWEEN 1 AND 1024),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','retry','completed','dead_letter','manual_review')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_error_code text CHECK (last_error_code IS NULL OR char_length(last_error_code) <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT account_deletion_reference_cleanup_lease_check
    CHECK (status <> 'processing' OR lease_until IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS account_deletion_reference_cleanup_claim_idx
  ON public.account_deletion_reference_cleanup_jobs(next_attempt_at,created_at)
  WHERE status IN ('queued','retry','processing');

ALTER TABLE public.account_deletion_reference_cleanup_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_deletion_reference_cleanup_jobs
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE public.account_deletion_reference_cleanup_jobs IS
  'Durable R2 temporary-reference cleanup queue captured before auth.users cascades generation jobs; deliberately has no Auth FK.';

CREATE OR REPLACE FUNCTION private.capture_account_deletion_reference_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.account_deletion_reference_cleanup_jobs(
    source_request_id,owner_id,object_path,status,last_error_code
  )
  SELECT
    j.request_id,
    j.owner_id,
    j.user_reference_path,
    CASE
      WHEN j.user_reference_path ~ (
        '^' || OLD.id::text || '/tmp/[A-Za-z0-9][A-Za-z0-9._/-]*$'
      )
      AND j.user_reference_path !~ '(^|/)\.\.?(/|$)'
      AND j.user_reference_path !~ '//'
      THEN 'queued'
      ELSE 'manual_review'
    END,
    CASE
      WHEN j.user_reference_path ~ (
        '^' || OLD.id::text || '/tmp/[A-Za-z0-9][A-Za-z0-9._/-]*$'
      )
      AND j.user_reference_path !~ '(^|/)\.\.?(/|$)'
      AND j.user_reference_path !~ '//'
      THEN NULL
      ELSE 'reference_path_unrecognized'
    END
  FROM public.memory_photo_generation_jobs AS j
  WHERE j.owner_id=OLD.id
    AND j.user_reference_path IS NOT NULL
    -- HTTPS references are external source URLs, not R2 object keys. They
    -- are dereferenced by the generation worker and are never deleted here.
    AND j.user_reference_path !~* '^https?://'
  ON CONFLICT (source_request_id) DO NOTHING;

  RETURN OLD;
END;
$function$;

REVOKE ALL ON FUNCTION private.capture_account_deletion_reference_cleanup()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS capture_account_deletion_reference_cleanup_before_auth_delete
  ON auth.users;
CREATE TRIGGER capture_account_deletion_reference_cleanup_before_auth_delete
BEFORE DELETE ON auth.users
FOR EACH ROW
EXECUTE FUNCTION private.capture_account_deletion_reference_cleanup();

CREATE OR REPLACE FUNCTION public.claim_account_deletion_reference_cleanup_jobs(
  p_limit integer DEFAULT 10
)
RETURNS TABLE(id uuid,owner_id uuid,object_path text,attempt_count integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'invalid_reference_cleanup_limit' USING ERRCODE='22023';
  END IF;

  -- A worker may crash after its final allowed claim. Expired final leases
  -- must be closed as dead letters rather than remaining stuck in processing.
  UPDATE public.account_deletion_reference_cleanup_jobs AS cleanup_job
  SET status='dead_letter',lease_until=NULL,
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
      lease_until=pg_catalog.clock_timestamp()+interval '3 minutes',
      updated_at=pg_catalog.clock_timestamp()
  FROM candidates AS c
  WHERE j.id=c.id
  RETURNING j.id,j.owner_id,j.object_path,j.attempt_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_account_deletion_reference_cleanup_job(p_job_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.account_deletion_reference_cleanup_jobs
  SET status='completed',lease_until=NULL,completed_at=pg_catalog.clock_timestamp(),
      updated_at=pg_catalog.clock_timestamp(),last_error_code=NULL
  WHERE id=p_job_id AND status='processing';
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fail_account_deletion_reference_cleanup_job(
  p_job_id uuid,p_error_code text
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
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.account_deletion_reference_cleanup_jobs
  SET status=CASE WHEN v_attempt >= 8 THEN 'dead_letter' ELSE 'retry' END,
      next_attempt_at=pg_catalog.clock_timestamp()
        + make_interval(secs => least(3600,30 * (2 ^ greatest(v_attempt-1,0))::integer)),
      lease_until=NULL,
      last_error_code=left(regexp_replace(coalesce(p_error_code,'r2_delete_failed'),'[^a-zA-Z0-9:_-]','','g'),100),
      updated_at=pg_catalog.clock_timestamp()
  WHERE id=p_job_id;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_account_deletion_reference_cleanup_jobs(integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_account_deletion_reference_cleanup_job(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_account_deletion_reference_cleanup_job(uuid,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_account_deletion_reference_cleanup_jobs(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_account_deletion_reference_cleanup_job(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_account_deletion_reference_cleanup_job(uuid,text) TO service_role;
