# POYOZZ proactive character messages — TEST runbook

## Current state

PR #442 is still Draft. The TEST Edge Function `proactive-message-worker` is deployed and the Vault send gate is OFF. This runbook is for an operator-only dry run; it does not enable scheduled or real sending.

## What players will experience when fully enabled

There will be no manual “send me a message” button. Eligible active Story chats can receive a curated character message on a later scheduled worker run, based on affinity/personality cooldowns and calendar/birthday events. The worker must skip archived/deleted/inactive chats, chats where the player is currently active, chats with 2+ unread proactive messages, and chats where the last proactive message was read but the player has not replied. No AI provider call is needed for these template messages. Encounter and group chats are out of scope.

## Operator TEST dry run

1. Confirm the Supabase project is TEST (`ouyewoagbmtqehbofrje`) and Vault key `poyozz_proactive_send_enabled` is not set to literal `true`.
2. In Supabase Dashboard → Edge Functions → `proactive-message-worker`, use the function test/invoke panel or a trusted local HTTP client. Send `POST` with JSON body `{ "batch_size": 5 }` and an `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>` header. Never paste the service-role key into a browser page, repository, chat, issue, or log.
3. The worker scans eligible Story sessions, queues/claims a bounded batch, loads curated templates, and persists generated jobs. With the Vault gate OFF it returns `generated_dry_run` and does not call the final-send RPC or insert player-visible chat messages.
4. Inspect the JSON response (`scan`, `claimed`, and per-job `results`) and then inspect `proactive_message_jobs` in the TEST database for generated dry-run records. A dry run may mutate the TEST job ledger; it is not a read-only preview.
5. Keep the send gate and scheduler OFF until the dry-run results, suppression behavior, and target-account scope have been reviewed and explicit activation is approved.

## Safety

- Never invoke against Production.
- Never enable the Vault send flag or Cron as part of a dry run.
- Service-role credentials are secrets; use only a trusted operator environment.
- The currently deployed Worker is not a player-facing UI. Feature activation requires reviewed scheduler/send configuration and PR integration/merge.
