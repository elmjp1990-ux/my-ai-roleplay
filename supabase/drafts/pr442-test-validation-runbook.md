# PR #442 — TEST validation and safe dry-run runbook

Status: Draft only. This runbook does not enable message delivery, cron, push notifications, or AI calls.

## Current safety baseline

- `is_proactive_message_send_enabled()` must return `false`.
- No proactive Cron job should exist in `cron.job`.
- Worker may be deployed ACTIVE, but it only queues and prepares deterministic template content while the send gate is false.
- Never call the hosted candidate scanner or worker casually: the worker scans eligible Story chats and creates durable jobs, even when delivery is disabled. Dry-run is not a no-op and may populate queue/generated rows.
- Do not use live player accounts for manual test runs. Prefer disposable synthetic fixtures in the local replay database.

## Preflight checks

Run read-only checks in TEST and record the result:

```sql
select public.is_proactive_message_send_enabled() as send_enabled;
select count(*) as proactive_cron_jobs
from cron.job where jobname ilike '%proactive%';
select count(*) as active_templates
from public.proactive_message_event_templates where active;
select status, count(*) from public.proactive_message_jobs group by status order by status;
```

Expected before activation: `send_enabled = false`, `proactive_cron_jobs = 0`, templates seeded and active, and no accidental queued/generated/sent/failed jobs.

## Local end-to-end validation

The disposable database contract test covers:
- enqueue idempotency and atomic claim;
- generated → finalizer lifecycle and exactly-once message insertion;
- unread proactive cap and read-without-reply pause;
- player reply resumes eligibility;
- archive cancels pending jobs and prevents later queueing;
- candidate scan inserts one deterministic daily/window job and repeat scan does not duplicate;
- 100 routine check-in variants and bounded affinity/personality cadence.

Run the migration replay workflow and worker contract CI. Hosted TEST is not a substitute for the disposable DB concurrency/fixture test.

## Delivery activation checklist (requires separate explicit approval)

1. Review PR and all required CI checks; merge only after approval.
2. Verify migrations and Worker version match the merged commit.
3. Keep the Vault send flag false during smoke tests.
4. Confirm Story-only scope, archive/delete/account-deletion gates, unread/read-without-reply suppression, and per-session idempotency against disposable fixtures.
5. Establish a monitoring and rollback owner; check queue status and function logs.
6. Only after a separately approved release decision, set the send flag and enable the scheduler. Never enable both implicitly as part of deployment.
7. Immediately verify a single controlled test account, then disable delivery and scheduler again if any unexpected behavior occurs.

## Out of scope

No real sends, user-facing opt-in UI, push notification delivery, production migration, or production scheduler activation is authorized by this PR draft.
