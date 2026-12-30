# POYOZZ proactive character messages — TEST runbook

## Current state

PR #442 is still Draft. The TEST Edge Function `proactive-message-worker` is deployed and the Vault send gate is OFF. This runbook is for an operator-only dry run; it does not enable scheduled or real sending.

## What players will experience when fully enabled

There will be no manual “send me a message” button. Eligible active Story chats can receive a curated character message on a later scheduled worker run, based on affinity/personality cooldowns and calendar/birthday events. The worker must skip archived/deleted/inactive chats, chats where the player is currently active, chats with 2+ unread proactive messages, and chats where the last proactive message was read but the player has not replied. No AI provider call is needed for these template messages. Encounter and group chats are out of scope.

## Operator TEST dry run — new API key

1. Confirm the Supabase project is TEST (`ouyewoagbmtqehbofrje`) and Vault key `poyozz_proactive_send_enabled` is not set to literal `true`.
2. Open Supabase Dashboard → Edge Functions → `proactive-message-worker` → Test/Invoke.
3. Use `POST` with JSON body:
   ```json
   { "batch_size": 5 }
   ```
4. Headers:
   - `Content-Type: application/json`
   - `apikey: sb_secret_...` (the project's **default Secret key**, copied from Settings → API Keys → Secret keys)
   - Do not send an `Authorization: Bearer ...` header. The new secret key is not a JWT.
5. The worker uses `@supabase/server` with `auth: "secret"` to validate the default secret key and obtain `ctx.supabaseAdmin`. The deployed function must have `verify_jwt = false` so the platform's legacy JWT verifier does not reject the new key.
6. The worker scans eligible Story sessions, queues/claims a bounded batch, loads curated templates, and persists generated jobs. With the Vault gate OFF it returns `generated_dry_run` and does not call the final-send RPC or insert player-visible chat messages.
7. Inspect the JSON response (`scan`, `claimed`, and per-job `results`) and then inspect `proactive_message_jobs` in the TEST database for generated dry-run records. A dry run may mutate the TEST job ledger; it is not a read-only preview.
8. Keep the send gate and scheduler OFF until the dry-run results, suppression behavior, and target-account scope have been reviewed and explicit activation is approved.

## Safety

- Never invoke against Production.
- Never enable the Vault send flag or Cron as part of a dry run.
- Secret keys bypass RLS. Never paste them into chat, source control, issues, logs, or screenshots.
- The currently deployed Worker is not a player-facing UI. Feature activation requires reviewed scheduler/send configuration and PR integration/merge.
