# Schema and platform catalog coverage matrix — 2027-01-02

Purpose: identify what is captured, what is only partially represented, and what still blocks a trustworthy disposable current-state fixture. This is a coverage register, not a claim that the current snapshots form a complete schema-only dump.

## Captured metadata

| Domain | TEST capture | Current coverage / limitation |
|---|---|---|
| Migration ledger | 343 TEST migration entries and SQL statements recovered | 14 meaningful SQL behavior differences remain archived and require source split/review; 166 of 180 drift comparisons equivalent/comment-only. |
| Tables and columns | 163 table/relation records | Columns and basic metadata captured; not a full `pg_dump --schema-only` DDL artifact. |
| Constraints | 728 | Catalog definitions and validation state captured. |
| Indexes | 329 | Definitions captured. |
| Functions | 266 | `pg_get_functiondef` captured; routine grants separately captured. Ownership/owner-level provenance and all dependent object links are not fully represented. |
| Triggers | 79 | Definitions and enabled state captured; trigger-function links normalized. |
| RLS policies | 115 | Expressions, roles, command and permissive mode captured; Storage's 12 policies are included. |
| Table grants | 1,695 | Table-level grants captured. |
| Column grants | 4,829 | Captured for POYOZZ-owned schemas and PUBLIC/anon/authenticated/service_role. |
| Routine grants | 580 | Captured; overload-specific identity resolution remains name-level where source metadata lacks identity arguments. |
| Schema ACL / default ACL | 25 / 9 | Captured; default ACL strings preserved raw. |
| Roles / memberships | 11 / 16 | Catalog metadata captured; provider role provisioning remains provider-managed. |
| Sequences | 5 | Sequence metadata captured; ownership/dependency edges need confirmation in full DDL. |
| Types | 0 custom types returned | No custom type rows in current query; verify domains, enums, ranges and composite types through broader catalog query before treating as complete. |
| Views | 1 | Definition captured; view dependencies are heuristic unless verified by PostgreSQL dependency catalogs. |
| Extensions | 78 available, 7 installed | Installed extension versions captured; extension prerequisites and provider availability differ between TEST and PRODUCTION. |
| Cron | 8 active jobs | SQL commands captured; Vault secret names only, no secret values. One job hardcodes the TEST URL. |
| Storage | 3 private buckets, 12 policies | Bucket MIME/size and object policy expressions captured; lifecycle/versioning/retention configuration is not captured here. |
| Event triggers | 6 | Provider-managed event triggers captured; do not replay them as POYOZZ-owned DDL. |
| Realtime | 1 publication, 0 member tables | Publication membership query returned empty. |
| Edge Functions | 23 TEST active, 0 PRODUCTION | Deployment metadata captured; source-auth review performed for the 8 TEST functions with `verify_jwt=false`. |
| Supabase Security Advisor | read-only TEST results | 75 public SECURITY DEFINER findings, 81 RLS-enabled/no-policy info findings, leaked-password protection disabled. Advisor output is not a schema object. |

## Not yet captured or only partially captured

1. **Full executable DDL:** no verified schema-only dump containing all table attributes, partitioning, ownership, comments, operators, casts, policies, grants, default privileges, extension objects and dependencies.
2. **Pre-ledger origin:** original pre-ledger DDL for `public.profiles` and `public.characters` remains unrecovered.
3. **PostgreSQL dependency catalogs:** operator/cast dependencies, partition parent/child relations, sequence ownership, view rewrite dependencies and routine dependency edges need explicit capture.
4. **Auth provider configuration:** Auth hooks, sign-in settings, password/leaked-password protection, redirect URLs and external identity provider configuration are outside the captured PostgreSQL schema.
5. **Secrets:** Vault secret names referenced by cron are known; values intentionally not exported. Edge Function secrets/environment values are not exported.
6. **Storage provider configuration:** lifecycle, object versioning, retention and R2 bucket configuration need separate provider-level capture.
7. **External services:** payment provider settings, OpenRouter keys/models, R2 credentials, email/SMS providers and callback URLs are not schema metadata.
8. **Runtime evidence:** no local PostgreSQL/Supabase replay has been executed because Docker is unavailable. No schema fingerprint comparison after replay exists.

## Fixture generation gate

Do not generate or apply a purported complete baseline until:
- a complete current-state schema-only source is available or all missing catalog domains are explicitly accepted as out-of-scope;
- pre-ledger profiles/characters provenance is resolved or a separately approved current-state reconstruction is labeled honestly;
- extension/platform prerequisites and Storage/Auth/Edge Function configuration are documented;
- dependency inventory has no unexplained FK/trigger references (currently 0 for captured FK/trigger targets);
- security inventory and provider-managed boundaries are reviewed;
- a disposable PostgreSQL/Supabase runtime can replay the fixture and produce matching schema fingerprints.

## Safety boundary

No SQL was generated or executed from this matrix. No TEST or PRODUCTION schema, data, permissions, extensions, Storage, Auth, Edge Functions or cron settings were changed.


## Additional exact catalog captures — 2027-01-02

- Function metadata: 266 rows including owner, language, volatility, parallel safety, SECURITY DEFINER flag, return type, `proconfig`, identity arguments and default-argument presence.
- View dependencies: 1 exact `pg_depend/pg_rewrite` relationship (`public.public_profiles` reads `public.profiles`).
- Sequence ownership: 5 exact sequence-to-table-column relationships.
- Partition relationships: 0 rows in POYOZZ-owned schemas.
- The dependency analyzer now uses these catalog relationships instead of SQL-text heuristics when snapshots are supplied. The security analyzer uses `prosecdef` and `proconfig` from catalog metadata.


## Expanded PostgreSQL catalog capture — 2027-01-02

- Relation attributes: 1,152 rows including type, nullability, default expression, identity/generated flags, storage/compression, collation, statistics target, inheritance flags and column ACL.
- Relation ownership/security: 123 rows (117 tables, 5 sequences, 1 view), including owner, persistence, partition flag, tablespace, reloptions, RLS/force-RLS and replica identity.
- Type catalog: 118 `typtype=c` relation row types; no custom enum/domain/range types (`typtype=e/d/r` count 0). No custom operators or casts in POYOZZ-owned schemas.
- Routine dependencies: 473 `pg_depend` rows. These catalog dependencies do not include PL/pgSQL function-body relation/function calls; those are deliberately not guessed.
- Comments: 148 relation/column/function comments and 3 schema owner/comment records.
- Catalog gaps reduced, but no verified schema-only dump or replay exists. PostgreSQL relation attributes, ownership, comments and ACLs still need to be reconciled into a deterministic DDL source before fixture generation.
