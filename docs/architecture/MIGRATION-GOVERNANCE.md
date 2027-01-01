# POYOZZ Migration Governance Standard

Status: Draft baseline standard  
Owner: POYOZZ engineering  
Repository: `elmjp1990-ux/my-ai-roleplay`  
Related audit: [TEST Migration Reconciliation Audit](./TEST-MIGRATION-RECONCILIATION-AUDIT.md)

## 1. Purpose and source of truth

This document defines the ongoing rules for creating, reviewing, testing, and deploying database migrations. It is intended for future contributors, coding agents, and operators so that migration history is not repeatedly rediscovered and so that TEST and PRODUCTION remain independently controlled.

The repository is the version-controlled source of truth for migration SQL and engineering procedures. The hosted Supabase migration ledger and live catalog are evidence of what was actually applied; neither should be silently rewritten to match repository filenames. The reconciliation audit records the current historical findings and unresolved drift.

Do not treat this draft as proof that the historical migration chain is fully replayable. The current baseline audit still has open blockers, including the unrecovered pre-ledger `profiles` / `characters` DDL and the need for a complete disposable-schema replay.

## 2. Non-negotiable safety rules

1. Never edit, rename, delete, or replace an already-applied migration merely to make filenames look consistent.
2. Never bulk-align migration versions from names alone. Compare the SQL body with the exact hosted ledger statement and inspect later migrations and live definitions.
3. Never run a migration against PRODUCTION as part of routine investigation. Production changes require an explicit deployment decision and a reviewed migration plan.
4. Keep TEST and PRODUCTION Supabase projects, credentials, data, and migration histories separate. Never copy TEST user data into PRODUCTION.
5. Do not mark a migration as applied manually to bypass a failed or uncertain deployment.
6. Treat data backfills, scheduled jobs, extension installation, security/ACL changes, and destructive operations as separately reviewable operational changes.
7. Do not claim that a migration is replay-safe solely because it uses `IF EXISTS` / `IF NOT EXISTS`; validate the actual resulting schema and behavior.

## 3. Creating a new migration

For each new schema or database behavior change:

1. Create one forward-only SQL migration with a unique timestamp prefix and descriptive snake_case name.
2. Do not modify historical migration files that may already have been applied.
3. Keep unrelated schema changes, data backfills, cron scheduling, and permission changes separate where practical.
4. Make the migration transactional where supported and appropriate. Document any operation that cannot be transactional.
5. Add explicit guards only when they preserve the intended behavior. Avoid hiding unexpected schema drift with broad exception handling.
6. Review all affected tables, functions, triggers, policies, grants, indexes, constraints, storage policies, extensions, and scheduled jobs.
7. Update generated database types and application contracts when the public schema/API changes.
8. Add or update regression tests for the changed behavior and for relevant authorization boundaries.

## 4. Required pull-request review checklist

Every PR containing a migration must state:

- Purpose and user-visible or operational impact.
- Whether the migration is schema-only, data-changing, security-related, or scheduler/extension-related.
- TEST and PRODUCTION project targets; never include secrets in the PR.
- Dependencies and required ordering.
- Whether the migration is safe on a fresh database and on the current TEST schema.
- Expected row counts or bounded criteria for data backfills, plus before/after verification queries.
- Rollback or forward-recovery plan. If rollback is unsafe, state that explicitly.
- Tests and CI checks run, with links or evidence.
- Whether generated types, RLS, grants, RPC callers, Edge Functions, and frontend contracts need updates.

Reviewers must inspect the SQL diff, not just the migration filename. Security changes require checking effective privileges and RLS behavior for anon, authenticated, and service_role as applicable.

## 5. Ongoing drift detection

The normal workflow is incremental:

- Compare newly added migration files with the current repository baseline.
- Check for duplicate or malformed version prefixes.
- Check whether any existing migration file was modified after it may have been applied.
- Compare the new migration against current TEST schema and migration history.
- Record the applied version and verification evidence after a successful TEST deployment.
- Re-run a full reconciliation only when evidence indicates drift, such as a manual SQL Editor change, a missing ledger entry, a modified historical file, an unexplained schema difference, or a failed replay.

A full historical audit is not required for every feature PR. However, any change to an already-applied migration triggers a targeted provenance review and must not be silently accepted.

## 6. Environment promotion

1. Develop and validate against the TEST project first.
2. Verify that the target environment is explicit before applying anything.
3. Confirm the migration ledger, schema preconditions, expected data impact, and relevant application tests in TEST.
4. Review the exact migration set intended for PRODUCTION. Do not assume TEST and PRODUCTION have identical histories.
5. Require explicit approval before applying to PRODUCTION.
6. After deployment, verify the PRODUCTION migration ledger, schema objects, permissions, and application health. Record the evidence.

A successful local synthetic replay is not proof that the hosted TEST or PRODUCTION database is safe to migrate.

## 7. Required records

Keep these records in the repository:

- This governance standard: durable rules for future work.
- `TEST-MIGRATION-RECONCILIATION-AUDIT.md`: dated evidence, counts, historical differences, and open blockers.
- Individual migration SQL files: immutable forward-change history.
- PR description and CI results: change-specific review and test evidence.
- Follow-up audit entries: append findings with date, environment, read-only vs mutating method, and exact evidence.

Do not duplicate the full audit into this standard. Update the audit for evidence; update this standard only when the process rules change.

## 8. Current baseline status and open blockers

As of the audit dated 2027-01-01 / follow-ups dated 2027-01-02:

- TEST history has 343 entries; repository has 373 migration SQL files.
- All 180 version/name-drift entries have been compared against candidate SQL bodies; 14 contain meaningful differences that require preservation or separate review.
- All 30 repository-only migration files have been classified against the TEST catalog, with partial, pending, absent, evolved, and obsolete cases retained as explicit follow-ups.
- The original pre-ledger `public.profiles` and `public.characters` CREATE TABLE source remains unrecovered.
- A TEST catalog metadata snapshot has been captured under `supabase/drafts/schema-baseline-2027-01-02/`, including table/column metadata, functions, policies, triggers, indexes, constraints, views, grants, ACLs, extensions, roles, event triggers, publications, cron and Storage bucket configuration. This is not yet a complete executable schema-only export.
- PRODUCTION was independently inspected: its migration history has 0 entries and it has no `public.*` POYOZZ application tables. It is an uninitialized application database, not a synchronized copy with ordinary drift.
- The 14 meaningful drift entries have exact TEST ledger SQL archived and a source-split register. Some later behaviors are confirmed by later TEST ledger entries; other repository candidates are not applied and remain gated.
- A disposable empty-database/branch replay and schema fingerprint comparison are not yet complete. No claim is made that the full migration chain is production-ready.

Before declaring the migration foundation complete, close the blockers recorded in the reconciliation audit, produce a complete schema fixture/replay proof, and independently compare PRODUCTION's migration history and schema. Until then, treat historical replay and PRODUCTION promotion as gated.

## 9. Instruction for future contributors and coding agents

Before changing database code:

1. Read this standard.
2. Read the latest relevant sections of the reconciliation audit.
3. Inspect the current migration file and relevant later migrations.
4. Inspect the target environment's migration ledger and live definitions using read-only queries before deciding what is missing.
5. State whether the work is investigation, source-only change, TEST mutation, or PRODUCTION mutation.
6. Never infer approval for a database mutation or production deployment from a request to "continue" general development.

When the audit and this standard disagree, the audit is authoritative for dated facts and current status; this standard is authoritative for the ongoing process rules.
