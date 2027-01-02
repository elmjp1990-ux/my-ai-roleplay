
# TEST current-state schema snapshot — 2027-01-02

This folder is a read-only catalog metadata capture for POYOZZ TEST. It is **not** a migration chain, not a pg_dump replacement, and not yet a replayable baseline. No application table rows or user content are included. Do not apply files in this folder to a hosted database.

## Captured artifacts

| Artifact | Scope |
|---|---|
| `test-tables-columns.json` | TEST verbose table and column inventory with RLS flags and structural metadata |
| `test-extensions.json` | Installed extension metadata |
| `test-functions.json` | Function definitions from public/private/admin_private |
| `test-policies.json` | Policies from public/private/admin_private/storage |
| `test-triggers.json` | Non-internal trigger definitions from public/private/admin_private/storage |
| `test-indexes.json` | Index definitions from public/private/admin_private/storage |
| `test-constraints.json` | Constraint definitions and validation state |
| `test-views.json` | View/materialized-view definitions found in application schemas |
| `test-grants.json` | Table grants |
| `test-routine-grants.json` | Routine grants |
| `test-default-acl.json` | Default ACL metadata |
| `test-schemas.json` | Schema owners and ACLs |
| `test-schema-acl.json` | Expanded schema privilege metadata |
| `test-sequences.json` | Application schema sequence metadata |
| `test-types.json` | Custom type inventory (zero rows in this capture) |
| `test-cron-commands.json` | Cron job metadata and command definitions; secret-pattern scan found no matches for the checked patterns |
| `test-buckets.json` | Storage bucket configuration metadata |
| `test-table-security.json` | Relation kind, RLS/force-RLS flags, relation options |
| `test-roles.json` / `test-memberships.json` | Relevant database role attributes and memberships |
| `test-event-triggers.json` | Event trigger definitions and owners |
| `test-publications.json` | Logical publication metadata |
| `test-schema-acl.json` / `test-schemas.json` | Schema ACLs and owners |
| `test-sequences.json` / `test-types.json` | Sequence and custom-type metadata |
| `14-ledger-exact-statements.json` | Exact TEST migration-ledger statements for the 14 meaningful drift entries; provenance archive only |\n| `normalized-catalog-model.json` | Generated normalized inventory with POYOZZ-owned schemas, Storage boundary, Supabase-managed schemas, and unclassified objects kept separate; no SQL |\n| `dependency-inventory-report.json` | Dependency edges for foreign keys, indexes, triggers, policies and heuristic view references; unresolved external targets remain visible; no SQL |

## Capture summary

- TEST migration history: 343 entries.
- TEST verbose table inventory: 163 records across application and Supabase-managed schemas.
- Function definitions captured: 266.
- Policies captured: 115.
- Non-internal triggers captured: 79.
- Indexes captured: 329.
- Constraints captured: 728.
- Table grants captured: 1,695.
- Cron jobs captured: 8.
- Storage bucket configuration records: 3.
- The 14-entry exact ledger archive includes all 14 expected versions, including embedded-name ledger entry `20261124092533`.

## Normalized catalog boundary\n\nThe normalized model treats `public`, `private`, and `admin_private` as POYOZZ-owned application schemas. `storage` is deliberately isolated as a platform boundary, not folded into app-owned objects. Known Supabase-managed schemas are kept separate. Schema-independent platform metadata such as extensions, Storage buckets, event triggers, cron jobs, roles, memberships, and publications is placed in its own global/platform category. Objects with an unknown schema remain unclassified and must be reviewed; they are never silently promoted to POYOZZ-owned. The model is inventory-only, emits no SQL, and remains marked non-replayable. Node built-in tests cover the classification boundary, schema-field variants, foreign-key edges, trigger-to-routine resolution, index/policy/view edges, and unresolved external targets. Dependency output is a review aid only: view references are heuristic, and function-body dependencies are deliberately not inferred.\n\n## Important limitations

1. The metadata capture is not yet proven complete. Publications and event triggers are now captured, and the custom-type query returned zero rows. Still review operators/casts, storage lifecycle configuration, auth hooks, extension-owned prerequisites, and provider-managed settings before calling it a complete baseline.
2. The snapshot does not contain a full executable DDL sequence. It must be converted into a disposable current-state fixture, with dependency ordering and explicit grants/policies.
3. The original pre-ledger `profiles` and `characters` historical DDL remains unrecovered. This current-state snapshot must not be represented as historical provenance.
4. A successful disposable replay and schema fingerprint comparison are still required.
5. Production currently has zero POYOZZ migration entries and no public application tables. Production bootstrap must be separately designed and approved; do not apply the TEST history wholesale.
6. The 14 exact ledger SQL bodies are also archived as individual `.sql` files under `historical-ledger/`, with candidate dispositions recorded in `14-drift-source-split-register.md`. These are provenance records, not runnable migrations.

## Safety

All captures in this folder were produced by read-only Supabase metadata/catalog queries on 2027-01-02. No TEST or PRODUCTION database mutation was performed. Files are for source review and fixture engineering only.


## Dependency graph refinement — 2027-01-02

The dependency report now emits explicit nodes for tables, functions, constraints, indexes, policies, triggers, and views. Constraint nodes point to their owning table; foreign-key constraint nodes point to the referenced table. Index, policy, and trigger nodes point to their owning table, and trigger nodes also point to their resolved function. This makes the graph useful for object-level review rather than representing indexes and policies only as anonymous edge sources.

The latest static CI run validates this graph and its synthetic fixtures. The generated report contains 1,560 nodes and 1,428 edges with zero unresolved FK/trigger references in the captured catalog. The zero-unresolved count is scoped to captured FK and trigger targets only; it does not imply complete DDL coverage, full routine-body dependency discovery, or replay safety. The report remains `replayable: false`.


## Security and privilege inventory — 2027-01-02

A separate security inventory now summarizes table grants, routine grants, schema ACLs, default ACLs, table RLS/force-RLS state, and policy counts. It preserves raw default ACL strings and explicitly marks overloaded routine grant matching as name-level/ambiguous when identity arguments are not present. It is a manual-review aid, not a security verdict.

Latest CI report counts: 128 table-security records, 1,695 table grants, 580 routine grants, 25 schema ACL entries, 9 default ACL entries, and 115 policies. One POYOZZ-owned table is queued for manual review because `public.public_profiles` has anon/authenticated SELECT grants while RLS is disabled. Six additional review entries belong to the Storage platform boundary and are kept separate from application findings. Eighty-three SECURITY DEFINER routine/grantee pairs are queued for manual review; this does not mean they are vulnerabilities. Twelve routine-grant rows map to overloaded names and require identity-argument-level resolution. No routine grants were unmatched in the captured function inventory.

The analyzer does not evaluate policy expressions, role inheritance, owner bypass, runtime call chains, or Storage lifecycle configuration. No permissions were changed. The report remains `replayable: false`.


## Column-level privilege capture — 2027-01-02

The TEST snapshot now includes `test-column-grants.json`, captured read-only from `information_schema.column_privileges` for POYOZZ-owned schemas and the `PUBLIC`, `anon`, `authenticated`, and `service_role` grantees. It contains 4,829 column-level privilege records. The security analyzer preserves these records and summarizes the client-visible columns on `public.profiles`, so view security is not assessed using table-level grants alone.


## Security inventory correction and advisor cross-check — 2027-01-02

The initial table-grant review classification of `public.public_profiles` was corrected after checking `relkind`: it is a view, not a table. The view has `security_invoker=true`; its base table `public.profiles` has RLS enabled and five captured policies. Column-level grants confirm that both `anon` and `authenticated` can SELECT exactly six profile columns: `id`, `handle`, `nickname`, `avatar_url`, `bio`, and `follower_count`. No direct client-grant/RLS-disabled application table finding remains in the latest report. The view remains separately documented for review.

The latest report counts 4,829 column grants, 90 RLS-enabled tables with no captured policies (81 POYOZZ-owned and 9 Storage platform tables), 6 Storage platform direct-grant review entries, and 83 SECURITY DEFINER routine/grantee pairs requiring manual review. The 81 POYOZZ-owned RLS-enabled/no-policy count matches the Supabase security advisor's informational finding; this is default-deny behavior, not automatically a vulnerability.

The read-only Supabase security advisor cross-check returned 12 public SECURITY DEFINER functions callable by `anon`, 63 callable by `authenticated`, and one warning that leaked-password protection is disabled. The 75 public-function advisor findings align with the public-schema subset of the local review inventory. Eight additional private-schema SECURITY DEFINER pairs remain in the local review list; do not infer API exposure without confirming configured exposed schemas. No permissions, Auth settings, RLS, or policies were changed.


## SECURITY DEFINER static profile — 2027-01-02

The security analyzer now records exact function signatures, configured search_path, simple `auth.uid()` presence, and a dynamic-SQL pattern signal for each captured SECURITY DEFINER function. The latest static report includes 247 SECURITY DEFINER functions: all 247 have an explicit function-level search_path, 240 set it to the empty path (`''`), and 7 use `'pg_catalog', 'admin_private'`. A simple source-text scan found `auth.uid()` in 68 definitions and no dynamic-SQL pattern matches. These are review signals only; absence of `auth.uid()` is not inherently a defect for trigger/worker functions, and pattern scans do not prove function safety.

The privilege inventory contains 83 SECURITY DEFINER function/grantee review pairs. Supabase Security Advisor independently reports 12 public functions callable by `anon` and 63 callable by `authenticated` (75 public-schema findings), matching the public subset. Eight private-schema pairs remain in the local review inventory; API exposure depends on project exposed-schema configuration. Supabase Advisor also reports leaked-password protection disabled. No grants or Auth settings were changed.


## Platform boundary inventory — 2027-01-02

See `PLATFORM-BOUNDARY-REVIEW-2027-01-02.md` for the TEST/PRODUCTION Edge Function comparison, installed extension prerequisites, 8 active cron jobs, Vault secret-name references, private Storage buckets and 12 Storage policies, Supabase provider event triggers, and Realtime publication membership. TEST has 23 active Edge Functions; PRODUCTION currently has none. Eight TEST functions have `verify_jwt=false` and were source-reviewed for their own authentication boundary. The `supabase_realtime` publication currently has zero table members.

The expanded snapshot contract now validates 26 files (including TEST Edge Function deployment metadata, PRODUCTION's empty function inventory, and Realtime publication members). Latest CI #65 passed with 26/26 files checked and zero contract errors. This remains metadata validation only, not a complete executable schema dump or replay.


## PRODUCTION bootstrap gap report — 2027-01-02

See `PRODUCTION-BOOTSTRAP-GAP-REPORT-2027-01-02.md`. PRODUCTION currently has zero POYOZZ migration entries, no POYOZZ public application relations, zero Storage buckets, zero Edge Functions, and zero Realtime publication members. It has the initial platform extensions only; `pg_cron` and `pg_net` are absent, and `supabase_vault` is 0.3.2 versus TEST 0.3.1. No Production bootstrap action has been taken.


## Coverage gate before fixture generation

See `SCHEMA-CATALOG-COVERAGE-MATRIX-2027-01-02.md` for the captured object counts, missing catalog domains, provider configuration gaps, and explicit fixture-generation gate. The current snapshots are not a complete schema-only DDL dump and have not been replayed. Do not generate/apply a purported complete baseline until provenance, missing catalog domains, platform prerequisites and disposable replay/fingerprint validation are resolved.


## Exact dependency and function metadata — 2027-01-02

Four additional catalog snapshots now capture 266 function metadata rows (owner, language, volatility, parallel safety, SECURITY DEFINER, return type, proconfig and identity arguments), 1 exact view dependency, 5 sequence ownership dependencies, and 0 partition relationships. The dependency analyzer now prefers `pg_depend/pg_rewrite` for view dependencies and includes sequence ownership and partition edges; SQL-text parsing remains only as a fallback for synthetic inputs without an exact snapshot. The security analyzer now uses catalog `prosecdef` and `proconfig` rather than relying solely on parsing function source text.


Latest dependency report after adding exact sequence ownership edges: **1,565 nodes, 1,433 edges, 0 unresolved**. The 5 sequence edges and the single exact `public_profiles → profiles` view dependency are now represented as catalog-backed relationships; the earlier 1,560/1,428 count was from before sequence nodes were added.


## Expanded PostgreSQL catalog capture — 2027-01-02

Additional read-only captures now include 1,152 relation attributes across 123 relations, 123 relation ownership/security records (117 tables, 5 sequences, 1 view), 118 row-composite types, 0 custom enum/domain/range types, 0 custom operators, 0 custom casts, 473 catalog-level routine dependency rows, 148 object/column/function comments, and 3 schema comment/owner records. The 118 composite types are PostgreSQL row types for relations, not 118 custom application types.

Routine dependency rows only expose dependencies PostgreSQL records in `pg_depend` (for example, schema and language dependencies). They do **not** reveal PL/pgSQL function-body table/function references; those require reviewed source analysis or runtime instrumentation and are not inferred with regex. No partitioned relations were found in the captured POYOZZ-owned schemas.

These snapshots remain catalog metadata, not a verified `pg_dump --schema-only` artifact. They do not make the fixture replayable.


## Anon-executable SECURITY DEFINER review — 2027-01-02

See `ANON-SECURITY-DEFINER-REVIEW-2027-01-02.md`. The source review found 14 SECURITY DEFINER routines with explicit anon EXECUTE grants (69 authenticated grants; 83 role/function review items total). Two private-schema routines are dependencies of RLS policies. The public count/leaderboard RPCs have some eligibility-check differences and `get_character_turn_counts(uuid[])` has no explicit array-size cap; these are review items, not confirmed exploits. An aggregate-only TEST query found 13 public/non-deleted characters, none archived, unapproved or rights-unconfirmed. No grants or functions were changed.


## Current Supabase Security Advisor reconciliation — 2027-01-02

See `ANON-SECURITY-DEFINER-REVIEW-2027-01-02.md` for the 12 anon and 63 authenticated SECURITY DEFINER RPCs actually exposed by PostgREST, the two private RLS helper exceptions, the pending legacy counter-RPC revoke migration, and the TEST/PRODUCTION Advisor comparison. Latest CI #95 passed; the expanded snapshot contract validates 40/40 files.


The coverage matrix was also reconciled to distinguish the 12 anon / 63 authenticated PostgREST findings from the wider SQL ACL inventory and to identify the 81 POYOZZ-owned RLS-without-policy tables. CI #96 passed for the preceding documentation state; this README refresh ensures the matrix update is included in the next validation run.
