# TEST / PRODUCTION platform-boundary review — 2027-01-02

This document records read-only platform metadata. It is not an instruction to copy provider-managed objects or secrets into a new project.

## Environment comparison

- TEST project: `ouyewoagbmtqehbofrje`; 23 active Edge Functions.
- PRODUCTION project: `wjlypezpyhyaszqzckmq`; 0 Edge Functions returned by the project inventory.
- PRODUCTION is therefore not an initialized application runtime. Do not copy TEST cron jobs, function URLs, or secrets without environment-specific bootstrap configuration.

## Installed TEST extensions

Only extensions with a non-null installed version are listed here. The source catalog contains additional available-but-not-installed extensions.

| Extension | Installed version | Schema |
|---|---:|---|
| plpgsql | 1.0 | pg_catalog |
| supabase_vault | 0.3.1 | vault |
| pg_cron | 1.6.4 | pg_catalog |
| pg_net | 0.20.4 | extensions |
| pg_stat_statements | 1.11 | extensions |
| pgcrypto | 1.3 | extensions |
| uuid-ossp | 1.1 | extensions |

The current worker/runtime prerequisites include `pg_cron`, `pg_net`, and `supabase_vault`. Other installed extensions are `plpgsql`, `pg_stat_statements`, `pgcrypto`, and `uuid-ossp`. Extension installation order and provider compatibility must be treated as bootstrap prerequisites, not replayed blindly.

## Active TEST cron jobs

All 8 captured jobs are active and run in the `postgres` database as `postgres`.

| Job | Schedule | State | Edge Function endpoint | Vault secret names referenced |
|---|---|---|---|---|
| poyozz-chat-deletion-purge | `*/5 * * * *` | active | purge-chat-deletions | chat_deletion_worker_service_role_key |
| poyozz-group-chat-turn-watchdog | `* * * * *` | active | SQL only | none |
| poyozz-group-watchdog-cron-history-cleanup | `17 3 * * *` | active | SQL only | none |
| poyozz-ai-generation-diagnostics-purge | `23 3 * * *` | active | SQL only | none |
| poyozz-encounter-weather-weekly-sync | `0 0 * * 0` | active | encounter-weather-sync | poyozz_supabase_url, poyozz_service_role_key |
| poyozz-encounter-weather-hourly-update | `55 * * * *` | active | encounter-weather-sync | poyozz_supabase_url, poyozz_service_role_key |
| personax-memory-album-generation-worker | `*/2 * * * *` | active | memory-album-worker | poyozz_supabase_url, poyozz_service_role_key |
| personax-memory-album-expiry | `17 3 * * *` | active | expire-memory-album-photos | poyozz_supabase_url, poyozz_service_role_key |

Vault secret names referenced by these jobs: `chat_deletion_worker_service_role_key`, `poyozz_service_role_key`, `poyozz_supabase_url`. Secret values were not queried or stored.

**Environment portability finding:** `poyozz-chat-deletion-purge` embeds the TEST project URL directly in its SQL command. Before creating the corresponding Production job, replace that URL with an environment-specific Vault setting (as the weather and memory jobs already do). Do not copy the TEST URL into Production.

## Storage buckets and policies

All 3 Supabase Storage buckets are private.

| Bucket | Visibility | Server-side file limit | Allowed MIME types |
|---|---|---:|---|
| character-avatar-videos | private | 15 MiB | video/mp4, video/webm, video/quicktime |
| character-illustrations | private | 10 MiB | image/jpeg, image/png, image/webp |
| personax-memory-photos | private | 10 MiB | image/jpeg, image/png, image/webp |

Captured Storage object policies:

| Policy | Command | Roles |
|---|---|---|
| Character illustration owner delete | DELETE | {authenticated} |
| Character illustration owner update | UPDATE | {authenticated} |
| Character illustration owner upload | INSERT | {authenticated} |
| Character illustrations visible to eligible viewers | SELECT | {anon,authenticated} |
| Character video owner delete | DELETE | {authenticated} |
| Character video owner update | UPDATE | {authenticated} |
| Character video owner upload | INSERT | {authenticated} |
| Character video visible to eligible viewers | SELECT | {anon,authenticated} |
| Existing session owners can read archived character assets | SELECT | {authenticated} |
| memory_photo_objects_delete_owner | DELETE | {authenticated} |
| memory_photo_objects_insert_owner | INSERT | {authenticated} |
| memory_photo_objects_select_owner | SELECT | {authenticated} |

The Storage policies scope owner writes/deletes to user-owned paths and apply active-account/character eligibility checks. Character illustration/video buckets are distinct from chat-memory photo cleanup. The `personax-memory-photos` bucket is still active: chat deletion/expiry workers and cron jobs reference it, so it must not be treated as an unused legacy bucket or renamed without a migration of object paths and workers.

The `character-illustrations` bucket allows 10 MiB per object while the product upload requirement has been described as 5 MiB maximum. UI-side validation may be stricter, but the server-side bucket limit is currently 10 MiB; consider aligning this after an approved change. `character-avatar-videos` is 15 MiB and `personax-memory-photos` is 10 MiB.

The R2 bucket `poyozz-ai-memories` is external to Supabase Storage and is not represented in this bucket inventory. R2 lifecycle, CORS, credentials, and object retention require a separate Cloudflare/R2 audit.

## Edge Function deployment inventory

| Function | Version | Status | Supabase JWT verification |
|---|---:|---|---|
| account-deletion-worker | v2 | ACTIVE | true |
| admin-image-studio | v5 | ACTIVE | true |
| character-profile-organization-worker | v21 | ACTIVE | true |
| admin-context | v3 | ACTIVE | true |
| encounter-schedule-organizer | v43 | ACTIVE | true |
| encounter-taiwan-calendar-sync | v11 | ACTIVE | false |
| purge-chat-deletions | v19 | ACTIVE | false |
| expire-memory-album-photos | v12 | ACTIVE | true |
| encounter-evaluation-worker | v15 | ACTIVE | true |
| encounter-session | v23 | ACTIVE | true |
| group-chat-turn | v74 | ACTIVE | true |
| memory-album-worker | v8 | ACTIVE | true |
| encounter-session-state | v16 | ACTIVE | true |
| encounter-turn | v41 | ACTIVE | true |
| admin-data | v11 | ACTIVE | false |
| chat-turn | v96 | ACTIVE | true |
| encounter-weather-sync | v13 | ACTIVE | false |
| memory-album-r2 | v4 | ACTIVE | true |
| proactive-message-worker | v4 | ACTIVE | false |
| ai-character-image-delete | v1 | ACTIVE | false |
| story-session | v20 | ACTIVE | true |
| ai-character-create | v2 | ACTIVE | false |
| site-content | v4 | ACTIVE | false |

### Functions with verify_jwt=false

These eight functions were source-inspected for their own authentication/authorization boundary:

- `admin-data`: validates the user's bearer token with Auth, checks `admin_has_my_permission` for the requested action, then creates a service-role client.
- `site-content`: allows public feed reads; read-state writes require a valid user token and bind the user ID from Auth.
- `ai-character-create` and `ai-character-image-delete`: validate the caller's user token before user-scoped operations; image deletion also validates the expected owner/path.
- `purge-chat-deletions`: uses `withSupabase({ auth: "secret:default" })` to require the configured Supabase Secret Key.
- `proactive-message-worker`: uses `withSupabase({ auth: "secret" })` for its worker secret.
- `encounter-weather-sync`: validates the bearer candidate through `verify_encounter_weather_cron_key`.
- `encounter-taiwan-calendar-sync`: requires an exact service-role bearer match.

This is a source-level auth-path review, not a runtime penetration test. Any future function with `verify_jwt=false` must have an equivalent explicit authentication boundary.

## Realtime and provider-managed objects

- Publication `supabase_realtime` exists with `puballtables=false`.
- The read-only `pg_publication_tables` query returned 0 table members. No table is currently included in this publication.
- 6 event triggers were captured. They are owned by `supabase_admin` and are Supabase/provider-managed extension hooks (GraphQL placeholder/access, pg_cron access, pg_net access, and PostgREST schema reload). Do not recreate these provider event triggers in a disposable or Production fixture.

## Remaining platform gaps

- Supabase Auth hooks and project-level Auth settings are not represented in the PostgreSQL catalog snapshot.
- R2 bucket lifecycle/CORS/object inventory is outside Supabase Storage and not captured here.
- Storage lifecycle configuration is not present in the captured bucket metadata.
- Cron commands contain references to Vault secret names only; secret values are intentionally excluded.
- Function deployment versions are captured, but secrets, environment variable values, and function invocation history are not part of this metadata snapshot.

## Safety boundary

All captures were read-only. No extensions, cron jobs, buckets, Storage policies, Edge Functions, publications, Auth settings, secrets, or project settings were changed.
