# Character Proactive Messaging — Implementation Plan

Status: Draft implementation specification. No production behavior is enabled by this document.

## Product rules

1. Characters may initiate messages for any affection level; special bond is not a prerequisite.
2. Frequency is system-calculated from affection band, personality traits, interaction recency, and cooldown. A scheduled check must not call an LLM.
3. Prefer deterministic persona/affection-aware templates for ordinary messages. Use LLM only for context-sensitive story continuation or rare special events.
4. Batch eligible LLM jobs across users/characters where practical, while strictly isolating each job's user/session/character context and validating output against a job ID. Failed jobs retry individually.
5. Never backfill missed proactive messages after a pause.

## Hard suppression gates

Before selecting a template or enqueueing any LLM work, exclude a chat when:
- parent session is deleted, deletion-requested, or archived;
- the user/account is inactive;
- the chat is currently being actively used;
- two or more proactive assistant messages in that chat remain unread;
- the latest proactive message was read but the player has not sent a subsequent user message;
- cooldown or rate limit has not elapsed.

Re-check these gates immediately before durable message insertion. Use idempotency keys and database-level locking/constraints so concurrent workers cannot exceed the unread cap or send duplicates.

Deleted and archived chats must not be counted in candidate scans, unread aggregation, batch prompts, template selection, or retry queues. Archive/delete must cancel pending proactive jobs.

## Unread and read-without-reply semantics

- Count only assistant messages explicitly tagged as system-initiated/proactive; do not count ordinary AI turn replies.
- Per-chat cap: two unread proactive messages. At >= 2, suppress new sends and avoid LLM cost.
- Read-without-reply: when the player reads the latest proactive message and no later player message exists in that session, pause further proactive messages. Reading is not a relationship penalty and must not change affinity.
- A subsequent player message clears the read-without-reply pause; it does not trigger immediate delivery or missed-message backfill. Frequency and cooldown are evaluated anew.
- Ensure read-state is reliable for all clients (read timestamp/read receipt or existing canonical unread mechanism); do not infer from a client-only flag.

## Initial frequency configuration (tunable, not hard-coded product truth)

Affection baseline minimum interval:
- 0–19: 72h
- 20–39: 48h
- 40–59: 36h
- 60–79: 24h
- 80–99: 18h
- 100+: 12h

Personality frequency multipliers:
- outgoing/enthusiastic 1.5
- clingy/dependent 1.8
- tsundere 1.0
- slow-warm/introverted 0.6
- cool/independent 0.5
- romantic/sentimental 1.2

These values should live in centrally configurable system data, support multiple traits with bounded combined multipliers, and be calibrated via test accounts. Do not let high multiplier bypass unread/read-without-reply/cooldown gates.

## Cost-saving message pipeline

1. Scheduled worker selects a bounded batch of candidate active sessions; no LLM call during broad scans.
2. Apply all suppression, cooldown, user activity, and frequency checks.
3. Pick a non-repeating template by persona, affection band, event category, and recently used template IDs.
4. Only context-sensitive/special cases enter an LLM queue.
5. Batch LLM requests where supported; every item carries an opaque job/session ID and minimal per-item context. Validate structured response mapping and prohibit cross-item context leakage.
6. Revalidate session status and unread/read-without-reply gates under lock before insert.
7. Persist message with an explicit proactive source/type marker, idempotency key, and audit metadata; update last-proactive timestamp and notification outbox.
8. On failure, retry only the failed item with bounded retries. No missed-event backlog and no duplicate delivery.

## Data model / implementation investigation required

Before executable migration:
- inspect existing single-chat chat_sessions, chat_messages, archive lifecycle, canonical read/unread tracking, relationship/affinity state, character persona tags, and notification outbox;
- reuse existing canonical read/archive fields instead of creating parallel state;
- decide whether a minimal proactive job ledger is needed for idempotency, cancellation, retries, and cost auditing;
- add a durable message source marker so proactive messages can be counted without misclassifying normal AI replies;
- define RLS/service-role access and worker claim semantics; lock active parent session first, then child/job rows, matching existing parent-first lifecycle protections;
- provide rollback-safe migrations and avoid touching deleted/archived session content.

## Acceptance tests

- Every affection band and personality configuration produces expected bounded intervals.
- Template path uses zero provider calls; LLM path is only selected for explicitly eligible special/contextual events.
- One unread proactive message permits consideration; two unread suppresses; concurrent workers cannot insert a third.
- Read latest proactive message with no subsequent player reply suppresses; player reply clears suppression but does not cause immediate send/backfill.
- Normal assistant replies do not count toward proactive unread cap.
- Archived/deleted sessions never enter candidate scans, LLM batch, retries, or sends.
- Archive/delete occurring during generation prevents final persistence and cancels queued work.
- Idempotent retries do not duplicate messages; per-item batch failure does not retry successful siblings.
- Account/session ownership and batch context isolation are tested.
- No production cron, Edge Function deployment, or hosted schema mutation until CI, review, and explicit acceptance are complete.


## Implemented foundation (2026-12-27)

Migration `20261227100000_proactive_message_job_ledger.sql` adds:
- `chat_messages.message_source` (`turn_reply` default, or `proactive`) and a partial index for proactive unread lookups.
- RLS-locked `proactive_message_jobs` durable ledger with idempotency key, job kind, template key, bounded attempts, status, generated content, and message reference.
- Service-role-only `queue_proactive_message_job(...)`, which locks the parent session first and rejects deleted, inactive, archived, hidden, account-deletion-pending, currently active, read-without-reply, or >=2 unread-proactive cases before queuing.
- Existing read-state authority is reused: `chat_conversation_read_states.last_read_at` and legacy `session_data.lastReadAt` are reconciled by greatest watermark. Normal assistant replies do not count toward the proactive unread cap.

This is still queue/policy infrastructure only. No sender, cron, LLM invocation, message insertion, notification, or hosted migration is enabled. Follow-up must add atomic worker claim/final-send revalidation, trusted message insert with `message_source='proactive'`, cooldown/frequency/personality selection, cancellation on archive/delete, and SQL/Deno integration tests before activation.


## Follow-up implementation and CI correction (2026-12-27)

- Queue RPC now also treats the actual legacy archive marker `session_data.archivedAt` as archived; checking only the boolean `archived` field was insufficient. Contract test explicitly asserts the marker is covered.
- The disposable synthetic-schema replay initially failed because its fixture predates `chat_conversation_read_states`. The test step now applies the canonical `20261208140000_unified_chat_read_states.sql` migration before the proactive ledger and contract checks, so the queue is tested against the real millisecond read watermark schema instead of a guessed duplicate.
- Current PR checks after the correction are running; no success is claimed until the updated replay completes.


## Worker claim lease foundation

Migration `20261227110000_claim_proactive_message_jobs.sql` adds `claim_proactive_message_jobs(batch_size, lease_seconds)`: service-role-only, bounded batch (1–25), bounded lease (60–3600 seconds), atomic `FOR UPDATE SKIP LOCKED` claim, attempts capped at five, and stale claimed jobs become reclaimable after lease expiry. It returns only the queued job's needed payload. It does not send, notify, or call AI; the final-send safety gate and persistence transaction remain required before production activation.


## Calendar-event template support

Migration `20261227120000_proactive_calendar_event_templates.sql` adds a service-role-only event catalog/template pool and deterministic resolver for New Year, Christmas, Taiwan public holidays, and player birthday. The birthday resolver accepts an optional date parameter but deliberately does not read or guess the user's profile field; runtime wiring is blocked until the canonical birthday field and permissions are audited. Calendar templates are intended to target about 100 varied messages per event and use no AI calls. See `supabase/drafts/proactive-calendar-and-birthday-message-design.md` for timezone, delivery-window, privacy, event-collision, and acceptance rules. This catalog/resolver does not enqueue or send messages.


## Atomic final-send slice (2026-12-27)

Migration `20261227130000_finalize_proactive_message_job.sql` adds a service-role-only finalizer. It locks the parent session before the job, rechecks deletion/archive/hidden/account-deletion, active-player, unread-cap, and read-without-reply gates, then inserts a `message_source='proactive'` assistant row and marks the generated job `sent` in one transaction. Suppressed generated jobs are cancelled with a reason code. Retried `sent` jobs return their linked message ID without duplicating transcript rows.

The existing assistant insert guard was extended with a narrowly scoped proactive branch: it requires service role, a transaction-local job ID, matching session, generated status, and exact generated content. The ordinary `turn_reply` branch still requires the existing paid chat-turn charge; no general assistant-write bypass was added. CI replay now applies calendar catalog/resolver and final-send migration before the expanded contract assertions. This is still database/contract foundation only: no worker sends or notification delivery is active.


## Canonical player birthday source confirmed

The profile/settings birth-date control writes the existing `profiles.birthdate` field; no duplicate profile field is needed. Migration `20261227140000_resolve_proactive_birthday_from_profile.sql` adds a service-role-only resolver that reads that field internally and returns only an event key. It does not return or place the full birthday date in the proactive worker payload or character context. The disposable replay workflow and contract test now include this resolver.


## Persisted frequency tuning data

Migration `20261227150000_proactive_frequency_policy.sql` stores the initial affection-band baselines and personality multipliers in backend-only tables and adds `calculate_proactive_message_min_interval(affinity, traits)`. The helper averages distinct recognized traits, uses neutral fallback for unknown tags, clamps the multiplier and resulting interval (6h–7d), and requires service role. It only returns a cooldown interval; it does not send or bypass any suppression gate. The scheduler still needs to read the correct Story/Encounter relationship source and normalized persona before applying this helper.
