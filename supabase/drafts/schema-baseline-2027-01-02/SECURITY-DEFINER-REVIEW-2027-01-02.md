# TEST SECURITY DEFINER review — 2027-01-02

This is a read-only manual-triage register based on the 2027-01-02 TEST catalog snapshot and Supabase Security Advisor. It is not a security certification and does not change grants or function definitions.

## Scope and counts

- Captured SECURITY DEFINER functions: 247.
- All 247 have explicit function-level `search_path`.
- 240 use `SET search_path TO ''`; 7 use `SET search_path TO 'pg_catalog', 'admin_private'`.
- 68 definitions contain `auth.uid()`; 5 captured functions with client grant candidates do not contain it directly, and must be checked for public-read intent or delegated authorization.
- The simple dynamic-SQL pattern scan found zero matches. This is not a proof that no dynamic execution exists.
- 83 function/grantee pairs in the local review register: 75 in `public` (12 `anon`, 63 `authenticated`) and 8 in `private`.
- Supabase Security Advisor independently reports 12 public SECURITY DEFINER functions executable by `anon` and 63 by `authenticated`; the 75 public findings align with the local register. The 8 `private` schema pairs are not included in those public API advisor findings; actual API exposure depends on the project's configured exposed schemas.

## Anonymous-callable public functions (12)

These are read endpoints based on the captured definitions:

- `get_character_comments_safe(uuid)`
- `get_character_comments_safe_page(uuid,integer,integer)`
- `get_character_turn_counts(uuid[])`
- `get_encounter_character_schedule(uuid)`
- `get_encounter_character_schedules(uuid[])`
- `get_encounter_character_schedules_with_scene(uuid[])`
- `get_encounter_city_weather()`
- `get_encounter_city_weather_v2()`
- `get_encounter_scene_catalog()`
- `get_encounter_scene_registry()`
- `get_public_character_leaderboard(text,integer,integer,text[],text)`
- `get_public_character_turn_count(uuid)`

The comments endpoints redact whisper-thread data based on caller/author context. Character/schedule/count endpoints filter public/eligible character data and use caller context where appropriate. Weather and scene catalog endpoints return public encounter metadata. These functions remain in the advisor review set because SECURITY DEFINER is privileged code; public-read intent and output filtering still require ongoing regression tests.

## Five authenticated/public review signatures without a direct auth.uid() text match

The absence of a direct `auth.uid()` expression is not itself a defect. The current captured definitions show:

1. `enqueue_character_profile_organization(uuid)` delegates to the two-argument overload, which checks `auth.uid()`, active-account state, and ownership via `character_profile_source_payload`.
2. `get_encounter_city_weather()` and `get_encounter_city_weather_v2()` are read-only weather metadata queries.
3. `get_encounter_scene_catalog()` is a read-only catalog query restricted to active, non-dynamic locations and approved, public, non-deleted, non-NSFW characters.
4. `mark_chat_session_read(uuid,bigint)` delegates to `mark_chat_conversation_read`, which checks `auth.uid()` and verifies session/group ownership before updating read state.

## Admin RPC distinction

- `admin_get_my_context()` and `admin_has_my_permission(text)` are granted to authenticated users but bind to `auth.uid()`; they verify active membership/permission.
- `admin_image_studio_insert_generation`, `admin_image_studio_list`, `admin_image_studio_save_template`, `admin_site_content_list`, and `admin_site_content_save` are granted to `service_role` and `postgres` in the captured routine-grant inventory, not to `anon` or `authenticated`. They are not part of the 75 client-callable Advisor findings.

## Other security findings

- The `public.public_profiles` relation is a view (`relkind=v`) with `security_invoker=true`; the base `public.profiles` table has RLS enabled and five policies. Column grants show `anon` and `authenticated` can SELECT only `id`, `handle`, `nickname`, `avatar_url`, `bio`, and `follower_count`.
- No POYOZZ-owned table was found with direct `PUBLIC`/`anon`/`authenticated` table grants while RLS is disabled in the latest captured inventory.
- 81 POYOZZ-owned tables have RLS enabled with no captured policies; this matches the Supabase Advisor informational finding. RLS with no policy is default-deny, but confirm each table's intended access model.
- 9 Storage platform tables also have RLS enabled with no captured policies; keep these separate from application-owned findings.
- Supabase Security Advisor reports leaked-password protection disabled. No Auth setting was changed.

## Required follow-up

1. Confirm the 8 `private` schema routine grant pairs against the project's Data API exposed-schema configuration.
2. Keep regression tests for the 12 public anonymous read RPCs, especially comment whisper redaction and public-character eligibility.
3. Review the 63 authenticated public SECURITY DEFINER functions for owner checks, account-active gates, permission checks, input bounds, and side effects; prioritize wallet, account deletion, chat session, and admin-context paths.
4. Decide whether to enable leaked-password protection before Production and test the sign-in UX.
5. Re-run Supabase Security Advisor after any approved permission/function/Auth changes.

## Safety boundary

All findings above are read-only observations. No TEST or PRODUCTION grants, functions, RLS policies, Auth settings, schema, or application data were modified. This register is review material only; it does not authorize migrations or production deployment.
