# Local disposable migration replay — 2027-01-02

## Purpose

Prepare a no-Supabase-Branch validation path for POYOZZ. This workflow is local-only and must never connect to either hosted TEST or PRODUCTION.

## Important current blockers

1. The original pre-ledger DDL for `public.profiles` and `public.characters` has not been recovered. The earliest recorded TEST migration assumes both tables already exist.
2. The 2027-01-02 TEST catalog capture is metadata, not a complete executable DDL dump or replayable fixture.
3. 14 migration files have meaningful SQL-body differences from their TEST ledger statements. Their source split is documented in `14-drift-source-split-register.md`; do not replay these candidates as though they were exact historical migrations.
4. 30 repository-only migrations have separate classifications in `TEST-MIGRATION-RECONCILIATION-AUDIT.md`; some are pending proposals or data operations, not part of TEST history.

Therefore, **do not run `supabase db reset` against the current migration directory and call the result a successful TEST replay**. It is expected to fail or create a schema that is not historically equivalent.

## Safe local setup

Use a disposable local PostgreSQL/Supabase stack only. Do not link the CLI to a hosted project, and do not run `supabase db push`, `supabase migration repair`, or hosted SQL commands as part of this exercise.

1. Install Docker Desktop (or a compatible Docker Engine) and the Supabase CLI.
2. From the repository root, inspect `supabase --version`, `supabase status --help`, `supabase start --help`, and `supabase db reset --help`. Use the installed CLI's documented syntax; do not assume flags from another version.
3. Confirm Docker is running.
4. Start the local stack with `supabase start`. Record the local project URL and local database connection details.
5. Before any reset, verify the database host is local (typically `127.0.0.1` / `localhost`) and not either hosted project ref:
   - TEST: `ouyewoagbmtqehbofrje`
   - PRODUCTION: `wjlypezpyhyaszqzckmq`

## Validation phases

### Phase A — static migration inventory (safe now)

- Check every file in `supabase/migrations` for a 14-digit timestamp prefix.
- Check for duplicate timestamp prefixes.
- Check that every migration is UTF-8 readable.
- Check SQL text for accidental credentials and environment-specific project references.
- Compare migration names against the TEST history reconciliation report.
- Keep the 14 meaningful drift entries and 30 repo-only entries explicitly flagged.

### Phase B — historical replay (blocked)

Do not start until the original base DDL has been recovered, or a separately approved historical reconstruction has been designed with a migration-by-migration delta map. Do not invent a baseline and label it as the original.

### Phase C — disposable current-state fixture (in progress)

Build a separate fixture outside `supabase/migrations/`, using a complete schema-only export from TEST or a rigorously verified catalog reconstruction. The fixture must include, at minimum:

- schemas, extensions and extension prerequisites;
- tables, columns, generated/default expressions and sequences;
- primary, unique, foreign-key and check constraints, including validation state;
- indexes;
- views and materialized views;
- functions/procedures, owners, security modes, search paths and routine ACLs;
- triggers and event triggers;
- RLS enable/force flags and policies;
- table, schema and sequence grants;
- default privileges;
- relevant publication and cron metadata;
- Storage bucket configuration and Storage policies;
- Auth hooks and provider-managed prerequisites where applicable.

Do not include application rows, user content, auth users, wallet balances, payment records, or secrets.

### Phase D — fingerprint verification

After a fixture is replayed into a fresh local database, capture the same catalog dimensions and compare normalized fingerprints against the 2027-01-02 TEST snapshot. Differences must be classified as expected platform/local-environment differences or unresolved drift. A successful SQL execution alone is not proof of equivalence.

## Completion criteria

- A fresh local database can be created without any hosted Supabase credentials.
- The fixture replay completes from an empty local database.
- Required catalog fingerprints match the captured TEST baseline, with every exception documented.
- No application rows, user data, wallet/payment data, or secrets are present.
- The validation report clearly distinguishes current-state fixture replay from historical migration replay.

## Current execution status

- Supabase hosted Branch creation was blocked because the organization/project is not on Pro or above. No branch was created.
- No paid Supabase upgrade is required for this local path.
- This ChatGPT execution environment does not expose a Docker daemon or a checked-out repository, so actual local container replay cannot be truthfully reported as run here.
- No hosted TEST or PRODUCTION schema changes were made.
