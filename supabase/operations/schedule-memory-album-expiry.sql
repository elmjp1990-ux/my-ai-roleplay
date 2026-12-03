-- Run only after the 90-day retention migration and expiry Edge Function deployment.
-- Reuse the existing TEST Vault secrets; do not create or commit credentials.
create extension if not exists pg_net;

select cron.unschedule(jobid)
from cron.job
where jobname = 'personax-memory-album-expiry';

select cron.schedule(
  'personax-memory-album-expiry',
  '17 3 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'poyozz_supabase_url')
      || '/functions/v1/expire-memory-album-photos',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'poyozz_service_role_key'),
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'poyozz_service_role_key')
    ),
    body := jsonb_build_object('scheduled_at', now()),
    timeout_milliseconds := 10000
  ) as request_id;
  $$
);
