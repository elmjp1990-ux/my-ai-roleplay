# POYOZZ Architecture & Engineering Standards

This directory contains durable engineering rules and dated technical evidence. Read the standard before changing database or deployment infrastructure.

## Start here

1. **[Migration Governance Standard](./MIGRATION-GOVERNANCE.md)** — ongoing rules for migration creation, review, TEST validation, and Production promotion. This is the process source of truth for future contributors and coding agents.
2. **[TEST Migration Reconciliation Audit](./TEST-MIGRATION-RECONCILIATION-AUDIT.md)** — dated evidence from the migration-history and live TEST catalog investigation, including unresolved blockers. This is the source of truth for the audit findings and status.

## How to use these documents

- Read the governance standard before making database changes.
- Read the latest dated audit sections before investigating migration history or replay safety.
- Add new evidence and findings to the audit; do not copy the whole audit into the standard.
- Change the standard only when the long-term process rules change.
- Keep migration SQL in `supabase/migrations/`; do not put fixtures or reconstructed baselines there unless they are approved forward migrations.
- Never infer permission to mutate TEST or PRODUCTION from a general request to continue development.
