# Local disposable migration replay — 2027-01-02

## Purpose

Prepare a no-Supabase-Branch validation path for POYOZZ. This workflow is local-only and must never connect to either hosted TEST or PRODUCTION.

## Important current blockers

1. The original pre-ledger DDL for `public.profiles` and `public.characters` has not been recovered. The earliest recorded TEST migration assumes both tables already exist.
2. The 2027-01-02 TEST catalog capture is metadata, not a complete executable DDL dump or replayable fixture.
3. 14 migration files have meaningful SQL-body differences from their TEST ledger statements. Their source split is documented in `14-drift-source-split-register.md`; do not replay these candidates as though they were exact historical migrations.
4. 30 repository-only migrations have separate classifications in `TEST-MIGRATION-RECONCILIATION-AUDIT.md`; some are pending proposals or data operations, not part of TEST history.
5. The repository's existing `scripts/build-disposable-schema-fixture.mjs` expects older `supabase/drafts/current-state-*.json` inputs from a November snapshot. Those input files are not present in the current 2027-01-02 snapshot directory. The old generator is not yet compatible with the new capture and must not be invoked as though it consumes the new files.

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

### Phase A — static migration inventory and snapshot contract (implemented; combined CI execution pending)

- Added `scripts/validate-migration-inventory.mjs` and `npm run validate:migrations`.
- Added `.github/workflows/migration-inventory-validation.yml` to run the static check on relevant pull-request/push changes and upload its JSON report.
- The script checks UTF-8, 14-digit migration prefixes, duplicate version prefixes and selected secret/project-reference patterns. It flags the 14 known meaningful SQL drift entries.
- The static script does not prove SQL equivalence, migration replay safety, or schema completeness.
- GitHub Actions run #3 completed successfully on commit `1edeb22341b1c20bbfa835a2c3a28e418bdc8e18`: 373/373 migration files had valid UTF-8 and 14-digit timestamp prefixes, 373 unique version prefixes, and zero static errors.
- The initial scan found one hard-coded TEST issuer URL in `20261210100000_harden_test_diamond_purchase_request_payload.sql`. Inspection confirmed this is an intentional issuer guard that prevents the TEST-only simulated purchase RPC from running outside the TEST project, not a credential. The validator now records this file as an explicit expected TEST-project guard rather than a secret warning.
- GitHub Actions run #4 completed successfully on commit `10b70812dc05c20ae63a16f8a110685f255c1fad`. The final artifact confirms 373 valid files, 373 unique versions, zero errors, 14 meaningful-drift warnings, and one separately documented expected TEST-project guard.
- Added `scripts/validate-schema-snapshot-contract.mjs` to check the 2027-01-02 snapshot envelope, TEST project identity, required record fields and table/column structure across the captured JSON files. It intentionally does not generate SQL or declare fixture readiness.
- Added `npm run validate:schema-snapshot` and `npm run validate:local-baseline`; the GitHub Actions workflow now runs both validators and uploads both reports.
- The updated workflow has not yet returned a run for the latest commit in the available GitHub status results. Do not claim the new snapshot contract validator has passed until a run is observed.
- Static success does not prove SQL equivalence or replay safety.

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

The 2027-01-02 capture currently has 163 table/managed-schema records, 266 functions, 115 policies, 79 triggers, 329 indexes, 728 constraints and 1,695 table grants. It also has separate routine grants, schema ACLs, default ACLs, sequences, event triggers, publications, cron and bucket metadata. The raw capture uses different field names and a broader managed-schema scope than the older fixture generator. A deliberate mapping/normalization layer and an explicit platform-object allowlist are required before generating SQL.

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
- A dedicated Git branch `chore/local-schema-replay-harness-20270102` was created; it is separate from PR #446.
- Static migration inventory script, snapshot contract validator, npm commands and GitHub Actions workflow were added. The previously reported migration-only run #4 passed, but the newly combined workflow run is not yet visible; the new snapshot validator remains unverified by CI.
- A draft PR #450 was opened briefly to inspect CI but closed without merge because the branch contains 304 commits relative to `main`; the work remains on its isolated branch and PR #446 is untouched.
- This ChatGPT execution environment does not expose a Docker daemon or a checked-out repository, so actual local container replay cannot be truthfully reported as run here.
- No hosted TEST or PRODUCTION schema changes were made.


### Phase B — snapshot contract and fixture readiness inventory (implemented; latest CI pending)

- Strengthened the snapshot validator so the table/column inventory is required rather than optional, and empty critical SQL-definition/name fields are rejected.
- Added `scripts/analyze-schema-fixture-readiness.mjs`. It reads the current catalog snapshots and emits `fixture-readiness-report.json` with object counts, schema distribution, cross-reference checks for policy/trigger targets, and explicit replay blockers.
- The readiness analyzer intentionally emits **no SQL**. It separates metadata completeness checks from DDL generation and cannot authorize replay.
- Added `npm run validate:fixture-readiness` and included it in `npm run validate:local-baseline`; CI uploads the readiness report alongside the other static reports.
- The latest combined workflow run for commit `a770938c76f2181df2a774fae679f5f1ef5be9c1` was not yet returned by GitHub at the time of this update. The earlier snapshot-contract-only workflow run passed; the newly added readiness analyzer is not yet claimed as CI-verified.
- The next implementation step is to inspect the readiness report, then build a normalized intermediate catalog model for **app-owned schemas only**. Supabase-managed schemas, roles, event triggers, extensions and cron jobs must remain prerequisite/metadata records unless explicitly approved for local emulation.
