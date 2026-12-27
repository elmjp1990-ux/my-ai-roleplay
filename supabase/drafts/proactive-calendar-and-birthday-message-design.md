# Proactive Calendar and Player Birthday Messages

Status: product/engineering design for PR #442. This document adds calendar-event behavior to the deterministic template pipeline; it does not enable sending.

## Supported event types

- Gregorian New Year (January 1)
- Christmas (December 25)
- Taiwan public holidays / important traditional calendar dates, sourced from the existing canonical Taiwan holiday calendar
- Player birthday, using only the birth date explicitly saved by the player in their profile/settings

Event detection is deterministic and should not call an LLM. The existing event resolver migration provides event keys for New Year, Christmas, Taiwan calendar holidays, and birthday when a date is supplied by the trusted profile lookup.

## Message pool

- Target about 100 curated messages per event category, with natural variations in wording and relationship tone.
- Store messages in the event template catalog, not in code or prompts.
- Select randomly while suppressing recently used template IDs; filter/weight by affection band and normalized character personality tags.
- Templates may interpolate only safe display values such as character name and player display name. Never interpolate private profile data or the player's full birth date into the visible message.
- Event templates use zero AI/provider calls. AI is reserved for a future optional story-aware event, behind a separate cost gate.
- Keep content appropriate across relationship levels: acquaintance, warming bond, close relationship, and romantic tone; do not assume a romantic relationship merely because it's a holiday.

## Calendar and timing rules

- Use Asia/Taipei as the event calendar timezone for Taiwan-oriented POYOZZ defaults, not the worker/server UTC date. If a future user timezone setting exists, make the policy explicit and consistent rather than guessing from device locale.
- A message may be sent only during a configurable delivery window on the event date; no catch-up message after that window and no burst of old holiday messages when a player returns.
- For birthday, match month/day only. The year of birth is not needed for annual event detection and must not be copied into message content, logs, job payloads, or AI context.
- If the player has not set a birthday, skip the birthday event quietly. Never infer it from account creation, conversations, or external sources.
- For February 29 birthdays, use a configurable policy (default February 28 in non-leap years) and test it explicitly.
- At most one calendar-event proactive message per session per local calendar day; if multiple event keys collide, prioritize birthday > New Year/Christmas > Taiwan public holiday, then record the event key so retrying cannot duplicate it.
- Calendar messages do not bypass the hard gates: deleted/archived/hidden session, account deletion pending, active player, unread proactive cap of 2, read-without-reply pause, idempotency, and final-send revalidation.
- A special-event opportunity does not create a backlog or reset the ordinary proactive cooldown. It may be considered as a separate event slot, but still respects the same anti-spam and delivery-window checks.

## Privacy and data-source requirements

- The canonical source is `profiles.birthdate`, populated from the profile/settings birth-date form. Reuse this field; do not add a duplicate birthday column. The service-only `resolve_proactive_calendar_event_for_user(user_id, date)` returns only an event key, not the private birth date.
- The worker should receive only a derived is_birthday_today / event key and not the complete date-of-birth value unless strictly required by the trusted resolver.
- Birthday must be user-editable and optional. Do not expose it to characters as secret profile metadata; only the fact that today is the user's birthday may be represented in a curated message.
- Add tests for absent birthday, leap-day policy, timezone boundary, duplicate event retries, event collision, archived/deleted sessions, and unread/read-without-reply suppression.

## Rollout

1. Catalog + deterministic date resolver (foundation only).
2. Add vetted message pool and selection logic with zero model calls.
3. Use the audited `profiles.birthdate` field through the service-only resolver and add worker event candidate selection.
4. Integrate atomic final-send RPC and notification outbox.
5. Dry-run on TEST accounts, inspect event selection and skip reasons.
6. Enable only after CI, review, and explicit product approval.
