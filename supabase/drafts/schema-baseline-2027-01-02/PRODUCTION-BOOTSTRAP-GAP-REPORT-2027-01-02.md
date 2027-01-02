# PRODUCTION bootstrap gap report — 2027-01-02

Read-only comparison of the POYOZZ TEST and PRODUCTION Supabase projects. No Production database, bucket, function, secret, Auth, or project setting was changed.

## Current Production state

Project: `wjlypezpyhyaszqzckmq`

- Migration history: 0 POYOZZ migration entries.
- No POYOZZ `public` application tables were returned by the information_schema inventory.
- Current visible relation counts by schema: `auth` 27, `extensions` 2, `realtime` 3, `storage` 10, `vault` 2. No `public` application schema relation group was returned.
- Supabase Storage buckets: 0.
- Edge Functions: 0.
- Realtime publication table members: 0.
- Production project status is ACTIVE_HEALTHY, but it is a platform-only, uninitialized POYOZZ application environment.

## Installed Production extensions

| Extension | Version |
|---|---:|
| pg_stat_statements | 1.11 |
| pgcrypto | 1.3 |
| plpgsql | 1.0 |
| supabase_vault | 0.3.2 |
| uuid-ossp | 1.1 |

## TEST-to-PRODUCTION prerequisite differences

| Capability | TEST | PRODUCTION | Bootstrap implication |
|---|---|---|---|
| Migration history | 343 entries | 0 entries | Do not copy TEST history blindly; use reviewed bootstrap plan. |
| POYOZZ app relations | Present | None | Production schema still needs initial baseline and migrations. |
| `pg_cron` | 1.6.4 installed | Not installed | Eight TEST cron jobs cannot be recreated until an approved extension/bootstrap step. |
| `pg_net` | 0.20.4 installed | Not installed | Edge Function HTTP cron dispatch prerequisites are absent. |
| `supabase_vault` | 0.3.1 | 0.3.2 | Platform version differs; do not pin TEST version without compatibility review. |
| Storage buckets | 3 private buckets | 0 | Create buckets and policies only after approved Storage design. |
| Edge Functions | 23 ACTIVE | 0 | Deploy selected reviewed functions with Production-specific secrets and JWT settings. |
| Realtime publication members | 0 | 0 | No current table membership to copy; decide deliberately if realtime is needed. |

## Production bootstrap sequence (proposal only)

1. **Recover initial schema provenance.** The original pre-ledger DDL for `public.profiles` and `public.characters` remains unrecovered. Do not claim a historically exact replay baseline until this is resolved, or explicitly approve a separate current-state reconstruction with a migration-by-migration delta map.
2. **Approve a minimal bootstrap.** Create only the platform prerequisites and first-party schema needed by POYOZZ. Keep provider-managed Auth, Storage, Realtime, Vault and extension objects distinct from POYOZZ-owned objects.
3. **Install extensions deliberately.** Confirm availability/compatibility for `pg_cron` and `pg_net`; accept the platform-managed Vault version rather than assuming TEST's 0.3.1.
4. **Apply reviewed schema and security migrations.** Reconcile the 14 meaningful TEST-ledger drift items and the repo-only migration register first. Revalidate grants, column grants, RLS, policies, triggers, indexes, constraints, functions and views.
5. **Create private Storage buckets and object policies.** Keep chat-memory photos, character illustrations and avatar videos separate. Confirm the server-side image size cap against the product's 5 MiB limit before creating the illustration bucket.
6. **Deploy Edge Functions from approved source.** Use Production-specific Supabase URL, keys, R2 credentials and provider secrets. Preserve each function's explicit authentication contract; do not blindly copy `verify_jwt=false`.
7. **Create cron jobs only after functions and secrets exist.** Replace the TEST-hardcoded `poyozz-chat-deletion-purge` URL with a Production Vault URL. Verify each job's schedule, endpoint, secret name, and idempotency.
8. **Review Auth and Realtime configuration.** Decide leaked-password protection, Auth hooks, exposed schemas, session settings, and whether any tables should join `supabase_realtime`.
9. **Run disposable replay and fingerprint checks before Production rollout.** No local PostgreSQL replay has yet passed; Docker is unavailable in the current environment.

## Explicitly not done

- No TEST migration history was applied to Production.
- No Production schema/table/data changes.
- No Production extensions installed.
- No Production Storage buckets or policies created.
- No Edge Functions deployed to Production.
- No Production cron jobs or Vault secrets created.
- No Production Auth or Realtime settings changed.
- No domain/DNS changes.
- No merge of PR #446 and no Production deployment.

This report is a planning artifact only. It does not authorize a Production bootstrap or deployment.
