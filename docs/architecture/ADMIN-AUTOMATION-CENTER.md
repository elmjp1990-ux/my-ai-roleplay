# POYOZZ Admin Automation Center — Phase 2 foundation

## Scope
This phase starts the real Automation Center on top of the admin RBAC foundation. The first migration creates server-only storage for automation definitions, execution history, and a retryable task queue. It does not turn on any automation, create a cron schedule, or send player-facing messages.

## Safety guarantees
- Definitions default to disabled; enabling requires a non-empty schedule specification.
- All tables live in `admin_private`, have RLS enabled and FORCE RLS, and are inaccessible to anon/authenticated browser roles.
- Only trusted server-side service-role code can access these tables.
- Run and queue records use unique idempotency keys to prevent duplicate effects.
- Queue claims are explicit; attempt count and maximum retry count are bounded (1–10, default 3).
- Errors are size-limited and should contain redacted summaries, not prompts, tokens, secrets, or full player message content.
- Schedule timezone defaults to `Asia/Taipei`; worker code must validate supported IANA timezones and DST behavior.
- The migration adds `automation.run` and `automation.approve` permissions. No browser UI may use a permission key as a substitute for a server-side authorization check.

## Planned initial automations (not activated)
1. Character autosave: after author edits, save the last stable draft after one hour of inactivity. Use a revision/hash idempotency key and never overwrite a newer edit.
2. Character-initiated messages: follow configured relationship/personality cadence and safety limits; stop when the chat has at least two unread messages or the player has read but not replied.
3. Calendar/event templates: New Year, Christmas, and player birthday messages, with player profile timezone/date validation and opt-out controls.
4. Automation operations: enable/disable/pause, dry-run, queue inspection, bounded retries, failure alert, and immutable admin audit entry.

## Required next implementation before activation
- Authenticated admin API that checks `automation.read/manage/run/approve` on every request and writes audit events.
- Worker with safe queue claiming, bounded retries, idempotent side effects, lock/lease expiry, and no browser-triggered execution.
- Scheduler/cron configuration with timezone tests and observability.
- Per-automation dry-run and TEST-only test recipients.
- Integration tests: anon/non-admin denial, duplicate idempotency, stale revision prevention, retry exhaustion, pause/disable respected, no player-facing sends while disabled.
- UI must show real API data only; do not render fabricated task counts or success metrics.
- Keep all definitions disabled until tests pass and an explicit operator activation is performed in TEST.

## Deployment posture
Feature branch and Draft PR only. Do not merge to main or deploy/promote to production without completed CI, API integration tests, and user approval.
