-- Run only after the async job migration and memory-album-worker deployment.
-- Reuses the existing Vault secrets created by schedule-memory-album-expiry.sql.
-- A single worker invocation processes one provider attempt; the next attempt is
-- picked up by the following run. This keeps the 2-model fallback durable.
create extension if not exists pg_net;

select cron.unschedule(jobid)
from cron.job
where jobname = 'personax-memory-album-generation-worker';

select cron.schedule(
  'personax-memory-album-generation-worker',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'personax_project_url')
      || '/functions/v1/memory-album-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'personax_service_role_key'),
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'personax_service_role_key')
    ),
    body := jsonb_build_object('scheduled_at', now()),
    timeout_milliseconds := 150000
  ) as request_id;
  $$
);
