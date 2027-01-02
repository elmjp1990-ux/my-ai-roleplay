# Hosted TEST schema catalog snapshot — 2027-01-02

**DISPOSABLE / RECONCILIATION ONLY. NOT A HISTORICAL MIGRATION CHAIN. NOT FOR PRODUCTION.**

Source: TEST Supabase project `ouyewoagbmtqehbofrje` (PostgreSQL 17.11, region ap-northeast-1).  
Captured at: `2027-01-02T14:27:33.327809+00:00`.  
Method: read-only PostgreSQL catalog queries based on `supabase/drafts/export-disposable-schema-catalog.sql`, expanded to include `admin_private`, plus Storage bucket/policy and cron schedule metadata. No application table rows, profile contents, character contents, chat contents, wallet contents, Auth user data, Storage objects, Vault secret values, or cron command text were exported.

## Snapshot files

- `hosted-test-schema-structure-2027-01-02.json`: relations, columns/defaults/comments, constraints, indexes, views, sequences, types and extensions.
- `hosted-test-schema-routines-2027-01-02.json`: application routine definitions, owners, security-definer flags, volatility, config/search_path and ACL metadata.
- `hosted-test-schema-security-2027-01-02.json`: relation/column/routine/schema/sequence/default privileges, RLS policies, triggers, Storage bucket/policy metadata, cron policies and schedule metadata.

## Captured counts

| Catalog category | Count |
|---|---:|
| Application tables | 117 (public 98, private 4, admin_private 15) |
| Relations including view/sequences | 123 |
| Columns including view columns | 1152 |
| Constraints | 702 |
| Indexes | 302 |
| Application routines | 267 |
| Application RLS policies (public/private/admin_private) | 103 |
| Storage policies | 12 |
| Cron policies | 2 |
| Application triggers (public/private/admin_private) | 68 |
| Storage buckets | 3 |
| Cron jobs (command deliberately omitted) | 8 |
| Installed extensions | 7 |

The application trigger count is scoped to `public`, `private`, and `admin_private`; it intentionally excludes Supabase-managed `auth` and `storage` triggers. The application policy count excludes Storage and cron policies, which are captured separately.

## Important limitations

- This is a current-state schema catalog, not a sequence of executable migrations.
- It does not recover the original pre-ledger `public.profiles` / `public.characters` CREATE TABLE source.
- It does not prove that all 347 TEST migration ledger entries have matching source files.
- It must not be run on or applied to Production. It is input for a disposable local fixture and object-by-object reconciliation only.
- Environment-specific settings such as the TEST five-minute account deletion grace period, TEST diamond purchase enablement, Vault values and live user data are not part of this schema snapshot.
- Before generating any Production baseline, classify TEST-only objects and confirm every dependency; do not replay all repository migrations on top of this snapshot.
