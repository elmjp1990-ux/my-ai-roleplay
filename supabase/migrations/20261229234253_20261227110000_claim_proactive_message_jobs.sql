-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234253 20261227110000_claim_proactive_message_jobs
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Atomic worker lease for queued proactive message jobs.
-- Claims are service-role-only and never send messages or invoke an AI provider.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_proactive_message_jobs(
  p_batch_size integer DEFAULT 10,
  p_lease_seconds integer DEFAULT 600
)
RETURNS TABLE (
  job_id uuid,
  idempotency_key text,
  session_id uuid,
  user_id uuid,
  character_id uuid,
  job_kind text,
  template_key text,
  generated_content text,
  attempt_count smallint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 25
     OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 60 AND 3600 THEN
    RAISE EXCEPTION 'invalid_proactive_job_claim_bounds' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT j.id
    FROM public.proactive_message_jobs AS j
    JOIN public.chat_sessions AS s ON s.id=j.session_id
    WHERE j.attempt_count < 5
      AND s.deleted_at IS NULL
      AND s.status='active'
      AND s.chat_mode='story'
      AND COALESCE(s.session_data->>'archived','false') <> 'true'
      AND NULLIF(s.session_data->>'archivedAt','') IS NULL
      AND COALESCE(s.session_data->>'hidden','false') <> 'true'
      AND NOT EXISTS (
        SELECT 1 FROM public.account_deletion_requests d WHERE d.user_id=s.user_id
      )
      AND (
        (j.status IN ('queued','failed') AND j.available_at <= clock_timestamp())
        OR (j.status = 'claimed'
            AND j.claimed_at < clock_timestamp() - make_interval(secs => p_lease_seconds))
      )
    ORDER BY j.available_at, j.created_at, j.id
    FOR UPDATE SKIP LOCKED
    LIMIT p_batch_size
  ),
  claimed AS (
    UPDATE public.proactive_message_jobs AS j
    SET status = 'claimed',
        claimed_at = clock_timestamp(),
        attempt_count = j.attempt_count + 1,
        updated_at = clock_timestamp()
    FROM candidates AS c
    WHERE j.id = c.id
    RETURNING j.*
  )
  SELECT c.id, c.idempotency_key, c.session_id, c.user_id, c.character_id,
         c.job_kind, c.template_key, c.generated_content, c.attempt_count
  FROM claimed AS c
  ORDER BY c.available_at, c.created_at, c.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_proactive_message_jobs(integer,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_proactive_message_jobs(integer,integer)
  TO service_role;

COMMENT ON FUNCTION public.claim_proactive_message_jobs(integer,integer) IS
  'Service-role-only atomic SKIP LOCKED worker lease. Stale claims are reclaimable; no message send or AI call occurs here.';

COMMIT;
