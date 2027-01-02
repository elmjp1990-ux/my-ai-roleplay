# SECURITY DEFINER functions executable by anon — source review

Captured: 2027-01-02  
Environment: TEST (`ouyewoagbmtqehbofrje`)  
Scope: read-only catalog metadata + source review. No grants, policies, functions or data were changed.

## Summary

- 14 SECURITY DEFINER routines have an explicit `EXECUTE` grant to `anon`.
- 69 SECURITY DEFINER routines have an explicit `EXECUTE` grant to `authenticated` in the security inventory. The review inventory therefore contains 83 role/function grant items, not 83 unique functions.
- All 14 anon-granted routines have function-level empty `search_path` (`SET search_path TO ''`).
- 10 of the 14 routines reference `auth.uid()`; 4 are independent of the caller identity.
- Two anon-granted routines are in the `private` schema. They are used by RLS policies, so their anon EXECUTE grant is not automatically an unnecessary public API exposure:
  - `private.comment_is_whisper_thread(uuid)` is called by `public.character_comments` policy `comments_select_visible` for `anon, authenticated`.
  - `private.current_user_is_adult()` is called by character and Storage policies to enforce NSFW age eligibility.
- The `private` schema grants USAGE to anon. Whether a schema is exposed through PostgREST is a separate project API configuration; this PostgreSQL catalog snapshot does not prove that every private-schema routine is HTTP-routable.

## Anon EXECUTE inventory

| Routine | Identity / input | Data or behavior | Source-level controls and review notes |
|---|---|---|---|
| `private.comment_is_whisper_thread(uuid)` | Comment UUID | Returns whether a comment's ancestor thread contains a whisper | RLS helper used by `comments_select_visible`; direct invocation can act as a boolean side channel if private schema is API-exposed. Keep required RLS execution; verify PostgREST exposed-schema configuration. |
| `private.current_user_is_adult()` | No args | Returns age-gate result for current Auth user | RLS helper used by character/illustration/Storage policies. Uses `auth.uid()`; unauthenticated returns false. Keep policy execution; verify API schema exposure. |
| `public.get_character_comments_safe(uuid)` | Character UUID | Returns all safe comments for one character | Redacts whisper content/author/parent where caller is not entitled; filters public/non-deleted characters and applies NSFW age gate. No row limit; paged sibling exists. Review whether any client still needs the unpaged RPC. |
| `public.get_character_comments_safe_page(uuid,integer,integer)` | Character UUID, limit, offset | Returns safe comments page | Same redaction and visibility logic; clamps page size to 1–10 and offset to nonnegative. |
| `public.get_character_turn_counts(uuid[])` | UUID array | Counts solo, group and archived assistant turns for eligible characters | Filters owner/public visibility, soft deletion and NSFW age gate. No explicit array cardinality cap; potentially expensive for large arrays. Also does not explicitly test `account_archived_at`, `review_status` or `rights_confirmed`. Review direct anon exposure and add a bounded contract if compatible. |
| `public.get_encounter_character_schedule(uuid)` | Character UUID | Resolves current encounter schedule | Delegates to internal resolver, which checks public visibility, non-deleted, approved, rights-confirmed and NSFW age eligibility; outer wrapper excludes archived accounts. |
| `public.get_encounter_character_schedules(uuid[])` | Up to 10 UUIDs | Batch encounter schedules | Explicitly bounds array to 1–10; requires public, approved, rights-confirmed, non-deleted characters. |
| `public.get_encounter_character_schedules_with_scene(uuid[])` | Up to 10 UUIDs | Batch schedules plus scene descriptions | Same bounded input and eligibility checks as batch schedule RPC. |
| `public.get_encounter_city_weather()` | No args | Returns current Taipei weather/fallback | Public city-level data; no caller identity required. |
| `public.get_encounter_city_weather_v2()` | No args | Returns current/forecast Taipei weather/fallback | Public city-level data; no caller identity required. |
| `public.get_encounter_scene_catalog()` | No args | Returns fixed scene catalog and public character counts | Requires active static scene and public, approved, rights-confirmed, non-deleted, non-NSFW characters. |
| `public.get_encounter_scene_registry()` | No args | Returns up to 3 dynamic scenes and public character counts | Requires active dynamic scene and public, approved, rights-confirmed, non-deleted characters; NSFW age gate applied. |
| `public.get_public_character_leaderboard(text,integer,integer,text[],text)` | Period, limit, offset, tags, search | Public character turn-count leaderboard | Filters public, non-deleted, non-archived characters and NSFW eligibility; period allowlist and pagination exist. Does not explicitly check `review_status='approved'` or `rights_confirmed IS TRUE`, unlike encounter public catalog functions. |
| `public.get_public_character_turn_count(uuid)` | Character UUID | Returns total public character turns | Filters public, non-deleted and NSFW age eligibility; does not explicitly check `account_archived_at`, `review_status` or `rights_confirmed`. |

## Aggregate TEST data consistency check

A read-only aggregate query returned:

- Public characters: 13.
- Public and not soft-deleted: 13.
- Public, not deleted, but account-archived: 0.
- Public, not deleted, but review status not approved: 0.
- Public, not deleted, but rights not confirmed: 0.
- Public and not deleted NSFW: 3.
- Public, not deleted, non-archived, approved, rights-confirmed and non-NSFW: 10.

This shows no current TEST rows violate those three eligibility dimensions, but it does not prove that future writes or imported data will preserve the invariant.

## Recommended follow-up

1. Confirm the Supabase API exposed-schema allowlist. Do not infer REST exposure solely from SQL grants or schema USAGE.
2. Check frontend and Edge Function callers for `get_character_comments_safe`; prefer the paged RPC if the unpaged endpoint is no longer required.
3. Add a compatible upper bound to `get_character_turn_counts` or remove direct anon execution if the client does not need it. Keep internal owner-context calls working.
4. Align public count/leaderboard eligibility checks with the canonical public-character rule (archived, approved, rights-confirmed), or enforce that invariant at the write boundary and test it.
5. Add regression tests for whisper redaction, NSFW gating, archived characters, review status, rights confirmation, and oversized UUID arrays before changing any grants or function definitions.

## Safety boundary

This is a source-level review, not a penetration test. No migration was authored or applied, no EXECUTE grants changed, and no TEST/PRODUCTION data or configuration changed.


## Supabase Security Advisor and repository reconciliation (same-day follow-up)

The live Supabase `get_issues(type='security')` check provides an important distinction between SQL ACLs and REST exposure:

- TEST Advisor status: `complete`.
- 12 anon SECURITY DEFINER functions are actually exposed through PostgREST RPC endpoints. The two additional anon-granted private-schema helpers above are not included in this REST-exposure finding; they remain RLS dependencies.
- 63 authenticated SECURITY DEFINER functions are exposed through PostgREST. The raw ACL inventory counted 69 authenticated grants because it also includes internal/private-schema functions.
- 81 POYOZZ-owned tables have RLS enabled with no policies. The raw catalog inventory has 90 when the 9 Storage platform tables are also counted.
- Auth Leaked Password Protection is disabled (warning).
- PRODUCTION Security Advisor status is `complete` with no findings, but PRODUCTION currently has no POYOZZ app schema, buckets or Edge Functions. An empty project scan is not evidence that the future application is secure.

The 12 PostgREST anon findings include `public.get_public_character_turn_count(uuid)`. A repository migration already exists at `supabase/migrations/20261210070000_restrict_legacy_public_character_turn_count_rpc.sql`; it revokes EXECUTE from PUBLIC/anon/authenticated while preserving the service_role grant. A read-only TEST check confirms this migration version is **not recorded** in `supabase_migrations.schema_migrations`, and the live ACL still allows anon/authenticated/service_role (not PUBLIC). The migration's source comment says the frontend now uses `get_character_turn_counts(uuid[])` instead. This is a known, narrowly scoped pending TEST migration; it was not applied during this catalog review.

Do not blanket-revoke the other anon RPCs: several are intentionally public data APIs with explicit filters, and two private helpers are required by RLS. Reconcile each Advisor finding against product call sites and function-level authorization before changing grants.
