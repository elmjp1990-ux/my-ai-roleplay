# Production Supabase Bootstrap Readiness

Last verified: 2027-01-01 (Asia/Taipei)

## Projects

| Environment | Project ref | Region | Status |
|---|---|---|---|
| TEST | `ouyewoagbmtqehbofrje` | `ap-northeast-1` | ACTIVE_HEALTHY |
| PRODUCTION | `wjlypezpyhyaszqzckmq` | `ap-northeast-1` | ACTIVE_HEALTHY |

## Read-only inventory

TEST currently reports:
- 343 applied migration history entries
- 98 public base tables, 1 public view, 230 public routines
- 103 public RLS policies
- 3 Storage buckets
- 23 deployed Edge Functions
- 8 pg_cron jobs

PRODUCTION currently reports:
- 0 applied migration history entries
- 0 public base tables, 0 public views, 0 public routines
- 0 public RLS policies
- 0 Storage buckets
- 0 deployed Edge Functions

The production project is initialized but is not application-ready.

## Critical migration source-of-truth blocker

At the time of inspection, the TEST database reports 343 applied migration versions. The PR branch `feature/admin-rbac-foundation` contains 313 SQL files under `supabase/migrations/`, while the default `main` branch contains 298. A direct version comparison shows substantial differences between TEST migration history and the SQL files in Git. There are also repository migration files whose versions are not present in the TEST migration history.

Therefore, do **not** run `supabase db push`, bulk-apply the current repository migration directory, or mark migration versions as applied on PRODUCTION yet. Doing so could omit live schema changes or apply a conflicting history.

## Safe bootstrap sequence

1. Reconcile TEST's complete applied migration history against every SQL migration file in the intended release branch.
2. Identify migrations applied directly to TEST without committed source files, and migrations in Git that were never applied to TEST.
3. Recover or author reviewed SQL for missing schema changes; do not infer SQL from migration names alone.
4. Build and validate a clean, ordered migration chain against a disposable empty database.
5. Apply that verified chain to the empty PRODUCTION project using an explicit production project ref.
6. Verify schema objects, RLS policies, grants, required extensions, Storage buckets and policies.
7. Deploy all 23 Edge Functions from the same release commit, including shared dependencies, with production-specific secrets. Review each function's JWT verification behavior.
8. Recreate and verify scheduled jobs only after required functions and secrets exist.
9. Configure Auth providers, redirect URLs, email templates, rate limits and production URLs.
10. Configure Vercel production environment variables. Keep TEST and PRODUCTION deployments isolated.
11. Perform smoke tests with dedicated test accounts before connecting the public domain.

## Data separation rules

- Do not copy TEST users, profiles, wallets, transactions, characters, chats, logs, or test payment records into PRODUCTION.
- Copy schema and approved non-user reference/configuration data only after review.
- Provision production secrets independently. Never copy TEST service-role/secret keys or provider credentials.
- Keep the existing TEST project unchanged during production bootstrap.
- Do not change DNS or route `poyozz.com` to the production deployment until all checks pass.

## Environment targeting safeguards

All CLI and automation operations that can mutate a Supabase project must require an explicit environment and project ref. Production operations must validate that the supplied ref equals the configured production project ref; they must never rely on the checked-in `supabase/config.toml` project id, which currently points to TEST.
