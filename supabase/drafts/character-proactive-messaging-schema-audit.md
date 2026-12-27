# Proactive Messaging — Existing Schema Audit and Next Implementation Slice

This file records repository evidence and the next safe implementation boundary for PR #442. It is deliberately not an executable migration or a runtime feature.

## Existing single-chat evidence

Repository inspection confirms:
- `public.chat_sessions` includes `id`, `user_id`, `character_id`, `character_name`, `status`, `character_snapshot`, `session_data`, `deleted_at`, and `chat_mode`.
- Archive state is currently represented in `session_data` (`archived`, `archivedAt`) and mirrored in client hydration as `session.archived` / `session.archivedAt`. Do not assume a dedicated `archived_at` SQL column.
- Chat-list loading filters `deleted_at IS NULL`, but archive exclusion must be added server-side to any proactive candidate query; UI filters are not sufficient.
- Client chat sync hydrates `lastAssistantMessageAt` and `lastReadAt` from session metadata. Existing unread/read-state contracts and `mark_chat_conversation_read` should be reused; do not create a parallel client-only read cursor.
- `chat_messages` is parent-linked through `session_id`; message `role`, `created_at`, and `deleted_at` are used in current unread and deletion logic.
- Existing session lifecycle and deletion guards use parent-first locks. Proactive insertion must lock/check the parent session before writing a message and must not revive deleted or archived sessions.

## Affinity evidence and caveats

- Existing encounter affinity is stored in `public.encounter_character_state` keyed by user and character, with affinity and relationship stage; affinity range is currently -100 to 100.
- Story/session relationship logic also uses per-session `session_data` and existing relationship functions. Do not assume Encounter state is the universal source for Story chats.
- Before runtime work, map each `chat_mode` to its canonical affinity source and define a safe default when no relationship record exists. Frequency bands in PR #442 are product proposal values, not current database constraints.
- Persona is available in session metadata (`session_data.persona`, `personaCustom`) and character snapshots; establish precedence and normalize traits before scoring.

## Next implementation slice

1. Write a schema proposal for a minimal proactive-event/job ledger, with opaque job ID, owner/session/character IDs, event kind, template ID or LLM batch ID, idempotency key, status, attempt count, scheduled/created/sent timestamps, and sent message ID. Use FK and RLS/grants only after validating the exact parent lifecycle and service-role path.
2. Define a canonical `is_session_eligible_for_proactive_message` database-side predicate: owner/account active, session not deleted, status active, not archived in JSON metadata, not currently interacting, cooldown passed, unread proactive count < 2, and no read-without-reply pause.
3. Define how a proactive message is tagged durably. Prefer a small structured message source marker if the current schema supports it; otherwise ledger-linked message IDs must be used to count only proactive messages. Never count ordinary assistant turn replies.
4. Implement a template-only deterministic path first (zero model calls), using a small approved template pool with recently-used-template suppression. Add LLM batch generation later behind an explicit feature flag and cost cap.
5. Add a worker dry-run mode that reports eligible candidates and skip reasons but does not send, enqueue LLM jobs, mutate chat data, or notify users.
6. Add concurrency tests for the two-unread cap and read-without-reply state. Final insert must re-check all eligibility predicates while holding the parent session lock.
7. Enable scheduled execution only after migrations replay, CI tests pass, a manual preview on test accounts is reviewed, and explicit approval is given.

## Read-without-reply state definition

For a chat with at least one proactive message, find the latest proactive message by persisted server timestamp. Pause if its canonical read watermark has reached that message and no later player-authored message exists. A subsequent player message clears the pause; it does not cause immediate send or backfill. Reading alone never changes affinity.

## Required acceptance cases

- archived JSON state and deleted parent are excluded from candidate selection and LLM batching;
- two unread proactive messages prevent any further template insert or LLM enqueue;
- latest proactive message read and no subsequent user message pauses sending;
- a player reply clears only the pause, not cooldown or rate limits;
- ordinary assistant replies do not count as proactive messages;
- deleted messages/session tombstones are not used as active candidate content;
- parent locking prevents concurrent worker inserts from exceeding cap;
- retries are idempotent and archive/delete cancels queued events;
- template selection has zero provider calls; LLM batch has per-item isolation and bounded retry;
- dry run produces auditable skip reasons without side effects.

## Status

Repository/schema-path audit note added to PR #442. No executable migration, message write path, worker, cron, AI call, push notification, or deployment is activated by this commit.


## First test artifact (2026-12-27)

Added `supabase/tests/proactive-message-queue-contract.sql` with disposable-DB assertions for:
- default classification of ordinary assistant replies (`turn_reply`);
- job ledger RLS and no direct client/public read grants;
- service-role-only execution of the queue RPC;
- presence of parent-row lock, deletion/archive/account-deletion checks, unread cap, read-without-reply pause, activity suppression, and idempotency logic;
- canonical read watermark remains bigint epoch milliseconds.

This is a contract assertion file, not yet an end-to-end behavior or concurrency test. The repository's `.github/workflows/supabase-local-migration-replay.yml` now applies the proactive migration and runs this assertion file against its disposable local Supabase database. The new workflow run is pending/not yet available, so execution has not yet been confirmed. Do not label proactive queue CI green until that run completes. Next tests should call the queue RPC with fixture sessions, verify each suppression result, and run concurrent queue calls under PostgreSQL before adding a sender.
