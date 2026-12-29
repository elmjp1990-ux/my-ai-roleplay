-- Opt-in pg_cron/pg_net dispatcher for the proactive worker.
-- This migration defines the scheduler but never activates it.
BEGIN;

CREATE OR REPLACE FUNCTION public.schedule_proactive_message_worker(
  p_enabled boolean DEFAULT false
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_project_url text;
  v_service_key text;
  v_send_enabled text;
  v_job_id bigint;
  v_command text;
BEGIN
  IF COALESCE(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  IF to_regclass('cron.job') IS NULL
     OR to_regclass('vault.decrypted_secrets') IS NULL
     OR to_regprocedure('cron.schedule(text,text,text)') IS NULL
     OR to_regprocedure('cron.unschedule(bigint)') IS NULL
     OR to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
    RETURN 'scheduler_extensions_missing';
  END IF;

  IF p_enabled IS NOT TRUE THEN
    FOR v_job_id IN
      SELECT jobid FROM cron.job
      WHERE jobname='poyozz-proactive-message-worker'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;
    RETURN 'disabled';
  END IF;

  SELECT decrypted_secret INTO v_project_url
  FROM vault.decrypted_secrets WHERE name='poyozz_supabase_url' LIMIT 1;
  SELECT decrypted_secret INTO v_service_key
  FROM vault.decrypted_secrets WHERE name='poyozz_service_role_key' LIMIT 1;

  SELECT decrypted_secret INTO v_send_enabled
  FROM vault.decrypted_secrets WHERE name='poyozz_proactive_send_enabled' LIMIT 1;

  IF COALESCE(v_project_url,'') !~ '^https://[a-zA-Z0-9-]+[.]supabase[.]co/?

  -- Cron command persists only secret names; credentials are resolved from Vault per run.
  v_command := $command$
    SELECT net.http_post(
      url := regexp_replace(
        (SELECT decrypted_secret FROM vault.decrypted_secrets
         WHERE name='poyozz_supabase_url' LIMIT 1), '/+$', ''
      ) || '/functions/v1/proactive-message-worker',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name='poyozz_service_role_key' LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := '{"batch_size":5}'::jsonb,
      timeout_milliseconds := 120000
    );
  $command$;

  FOR v_job_id IN
    SELECT jobid FROM cron.job
    WHERE jobname='poyozz-proactive-message-worker'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'poyozz-proactive-message-worker',
    '*/30 * * * *',
    v_command
  );

  RETURN 'scheduled';
END;
$function$;

REVOKE ALL ON FUNCTION public.schedule_proactive_message_worker(boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_proactive_message_worker(boolean)
  TO service_role;

COMMENT ON FUNCTION public.schedule_proactive_message_worker(boolean) IS
  'Opt-in 30-minute dispatcher for the proactive Story worker. Disabled by default; requires Vault URL/key and deployed Edge Function. Scheduling additionally requires the Vault secret poyozz_proactive_send_enabled=true; the Worker independently requires POYOZZ_PROACTIVE_SEND_ENABLED=true.';

COMMIT;

     OR COALESCE(v_service_key,'')='' THEN
    RETURN 'vault_secrets_missing';
  END IF;
  IF lower(COALESCE(v_send_enabled,'')) <> 'true' THEN
    RETURN 'proactive_send_flag_not_enabled';
  END IF;

  -- Cron command persists only secret names; credentials are resolved from Vault per run.
  v_command := $command$
    SELECT net.http_post(
      url := regexp_replace(
        (SELECT decrypted_secret FROM vault.decrypted_secrets
         WHERE name='poyozz_supabase_url' LIMIT 1), '/+$', ''
      ) || '/functions/v1/proactive-message-worker',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name='poyozz_service_role_key' LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := '{"batch_size":5}'::jsonb,
      timeout_milliseconds := 120000
    );
  $command$;

  FOR v_job_id IN
    SELECT jobid FROM cron.job
    WHERE jobname='poyozz-proactive-message-worker'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'poyozz-proactive-message-worker',
    '*/30 * * * *',
    v_command
  );

  RETURN 'scheduled';
END;
$function$;

REVOKE ALL ON FUNCTION public.schedule_proactive_message_worker(boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_proactive_message_worker(boolean)
  TO service_role;

COMMENT ON FUNCTION public.schedule_proactive_message_worker(boolean) IS
  'Opt-in 30-minute dispatcher for the proactive Story worker. Disabled by default; requires Vault URL/key and deployed Edge Function. Actual sends remain independently gated by POYOZZ_PROACTIVE_SEND_ENABLED.';

COMMIT;
