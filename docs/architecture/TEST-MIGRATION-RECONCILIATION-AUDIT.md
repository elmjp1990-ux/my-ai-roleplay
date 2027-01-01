# TEST Migration Reconciliation Audit

Audit date: 2027-01-01 (Asia/Taipei)  
Repository: `elmjp1990-ux/my-ai-roleplay`  
Branch: `feature/admin-rbac-foundation`  
Audited branch HEAD: `018606c7affd076f4b4d6fc7131d6c3bb4216186`  
TEST project ref: `ouyewoagbmtqehbofrje`

## Counts

- TEST migration history: 343 entries.
- SQL migration files in the current audited branch: 373.
- Exact version + name matches: 163 of 343 applied TEST entries.
- 180 entries still have version/name drift: 167 have the same recorded name but a different local timestamp; 13 have a timestamp embedded in the recorded migration name.
- After normalizing repeated timestamp prefixes, all 343 TEST entries have a candidate local SQL file by name.
- 30 repository migration files have no matching normalized name in TEST history.
- The migration directory has no duplicate version prefixes and no malformed timestamp prefixes.

These are filename/name reconciliation counts only. A name match does not prove that the SQL bodies are identical. The 180 drifted entries must be compared with the stored TEST ledger statements before the filenames can safely be aligned.

## TEST history entries without exact normalized filename match

No TEST entry is completely unmatched after normalizing repeated timestamp prefixes. However, only 163 entries currently have exact version + name filenames. The remaining 180 are timestamp/name drift and are not yet replay-safe.

## Repository files without exact normalized TEST history name

```text
20261015151500 optimize_rls_auth_initplan_policies
20261016003000 guard_chat_turn_assistant_upsert
20261017013000 validate_group_name_length_constraint
20261019100000 add_chat_group_pinned
20261020120000 restrict_test_diamond_grant_rpc
20261020150000 soft_delete_memory_photo_rpc
20261021090000 public_character_turn_count
20261024170000 fix_owner_nsfw_character_read
20261024180000 fix_nsfw_public_rpc_age_gate
20261104130000 reconcile_stale_story_chat_turns
20261104140000 restrict_chat_turn_rpc_execution
20261106140000 expand_story_phone_events_to_five_fields
20261111130000 activate_chat_message_write_guards
20261113040000 retain_cron_job_history_seven_days
20261113050000 allow_existing_chat_character_media_read
20261113060000 allow_chat_snapshot_image_storage_reads
20261114130000 add_bounded_character_comment_reads
20261114200000 batch_character_story_and_encounter_schedule_reads
20261115090000 batch_followed_author_latest_characters
20261116170000 preserve_group_character_avatar_snapshots
20261116171000 allow_existing_chat_portrait_access
20261116172000 backfill_existing_chat_snapshot_image_paths
20261120030000 seed_encounter_relationship_state
20261120040000 mark_encounter_ended_when_schedule_closes
20261120151000 atomic_encounter_pause_resume_metadata
20261120152000 opt_in_encounter_evaluation_worker_scheduler
20261121100000 character_age_as_text
20261122140000 encounter_schedule_natural_locations_and_rain_fallbacks
20261215153000 update_daily_companion_task_description
20270101050000 site_content_publication_timestamp
```

## Repository structural blockers

The following cleanup has been completed:

- Removed four malformed timestamp-less copies that duplicated valid timestamped migrations.
- Aligned eight already-applied migration files to the exact version recorded in TEST.
- Restored three additional exact ledger entries where the TEST history contains duplicate/embedded migration names: the earlier `isolate_character_private_info`, the second `group_chat_billing_per_character`, and the later timestamp-prefixed Encounter schedule location-label migration. Their SQL was compared with the ledger; the whisper policy's extra schema-usage grant was separated because the following `allow_anon_rls_whisper_helper` migration owns that grant.
- Moved the historical manual SQL `20261015_character_soft_delete.sql` to `supabase/drafts/character-soft-delete-manual-origin.sql`. It is no longer treated as a tracked migration.
- Current migration directory has **no duplicate version prefixes** and **no malformed version prefixes**.

The remaining 180 version/name drift entries still need SQL-level comparison. Do not bulk-rename them based on names alone. Some local files differ from the ledger SQL body, so blindly renaming could make the production replay diverge from TEST.

## Repository-only migrations requiring classification

```text
20261015151500 optimize_rls_auth_initplan_policies
20261016003000 guard_chat_turn_assistant_upsert
20261017013000 validate_group_name_length_constraint
20261019100000 add_chat_group_pinned
20261020120000 restrict_test_diamond_grant_rpc
20261020150000 soft_delete_memory_photo_rpc
20261021090000 public_character_turn_count
20261024170000 fix_owner_nsfw_character_read
20261024180000 fix_nsfw_public_rpc_age_gate
20261104130000 reconcile_stale_story_chat_turns
20261104140000 restrict_chat_turn_rpc_execution
20261106140000 expand_story_phone_events_to_five_fields
20261111130000 activate_chat_message_write_guards
20261113040000 retain_cron_job_history_seven_days
20261113050000 allow_existing_chat_character_media_read
20261113060000 allow_chat_snapshot_image_storage_reads
20261114130000 add_bounded_character_comment_reads
20261114200000 batch_character_story_and_encounter_schedule_reads
20261115090000 batch_followed_author_latest_characters
20261116170000 preserve_group_character_avatar_snapshots
20261116171000 allow_existing_chat_portrait_access
20261116172000 backfill_existing_chat_snapshot_image_paths
20261120030000 seed_encounter_relationship_state
20261120040000 mark_encounter_ended_when_schedule_closes
20261120151000 atomic_encounter_pause_resume_metadata
20261120152000 opt_in_encounter_evaluation_worker_scheduler
20261121100000 character_age_as_text
20261122140000 encounter_schedule_natural_locations_and_rain_fallbacks
20261215153000 update_daily_companion_task_description
20270101050000 site_content_publication_timestamp
```

A read-only catalog pass confirms that some effects represented by repository-only migrations already exist in TEST or have been superseded: for example `chat_groups.pinned`, `characters.age` as text, the chat-message assistant-update guard trigger, bounded character-comment reads, and the character-media read helpers. The `test_grant_diamonds_200()` routine is absent. These findings are not sufficient to classify every migration; each SQL file must be compared with current object definitions and the later applied migrations.

## Restored migration SQL from the TEST ledger

On 2027-01-01, 65 TEST migration SQL bodies were read from the existing `supabase_migrations.schema_migrations.statements` ledger using SELECT-only queries. The 62 previously unmatched files and three duplicate-name history entries were added under their exact recorded version and name. The SQL bodies are the ledger's stored statements; original source comments and formatting are not guaranteed, and embedded historical comments may be stale. The recovered set includes the proactive messaging/calendar worker migrations and admin automation/site-content migrations from late December and January.

No migration was executed or marked applied during recovery. No TEST or PRODUCTION database state was changed. Secret-pattern, Vault-secret-call, email-address, UUID-literal, and direct Auth/profile/wallet seed-insert scans found no suspicious content in the recovered statements.

## Foundational schema and later direct-SQL provenance

Existing investigation documents in this repository already establish an additional replay blocker:

- `supabase/drafts/characters-baseline-provenance-2026-11-02.md` records that the earliest tracked migration, `20261015065943 / isolate_character_private_info`, assumes both `public.characters` and `public.profiles` already exist.
- That migration creates `character_private_info`, moves private fields, and does not create either base table.
- The same investigation found no tracked migration that creates the original `public.characters` or `public.profiles` tables.
- `supabase/drafts/synthetic-disposable-baseline-design-2026-11-02.md` explicitly warns against inventing an original baseline from current state and calling it historical truth.

The moved `supabase/drafts/character-soft-delete-manual-origin.sql` file records that this SQL was manually applied through the Supabase SQL Editor. A read-only catalog check on current TEST confirms its main effects exist: `characters.deleted_at`, `characters.deletion_reason`, `soft_delete_character()`, `character_is_not_soft_deleted()`, and the soft-delete restore trigger. The specific policy from that old SQL is no longer present under its original name, indicating later policy changes. The original SQL must be treated as a historical manual change, not blindly replayed as-is.

The 13 proactive-message / calendar-worker migration SQL bodies from 2026-12-29 were included in the 62 recovered ledger entries. Their exact SQL statement bodies are now tracked, though their historical comments may be stale.

Consequently, the current synthetic CI replay is useful for testing selected isolated migrations against a synthetic schema, but it is not evidence that the complete hosted TEST schema can be recreated from the repository's migration folder alone.

## Required next review


1. Compare all 180 version/name-drift files against their exact TEST ledger statement bodies; preserve any later un-applied edits separately.
2. Recover exact files for duplicate remote migration names where one local file currently represents more than one TEST history entry.
3. Classify the 30 repository-only migrations as already-manually-applied, superseded, intentionally pending, data backfill, or obsolete.
4. Recover/reconstruct the missing pre-ledger `profiles` / `characters` foundation with catalog-level verification; do not invent it from partial column lists.
5. Compare live TEST schema (tables, columns, constraints, indexes, RLS, grants, functions, triggers, extensions, storage policies and scheduled jobs) with the resulting replay.
6. Build and validate a clean baseline + migration chain against a disposable empty database.
7. Only after a successful replay and review may migrations be applied to PRODUCTION.

## Safety

No database was modified during this audit. No migration was applied or marked as applied. Production remains empty. TEST remains unchanged. Do not deploy to PRODUCTION, alter DNS, or copy TEST user data as part of this reconciliation.


## SQL body comparison progress — first 36 drift entries

A read-only sample of the first 36 drift entries (ordered by TEST migration history) was compared against the matching repository candidate files. Comparison ignores SQL comments and whitespace; files that failed this normalization were manually inspected before classifying them.

- 33 of 36 sampled entries are semantically equivalent after manual review.
- 3 entries contain meaningful SQL differences and must not be silently renamed or overwritten:
  - TEST version `20261015153435` (`harden_character_soft_delete_helper_rpc`): ledger revokes EXECUTE on the helper from PUBLIC/anon/authenticated; repository candidate changes the function to SECURITY INVOKER instead. These are different security decisions.
  - TEST version `20261021093628` (`add_character_phone_settings`): ledger adds the JSON object constraint directly; repository candidate first drops the constraint if it exists, then adds it. This is an idempotence/replay behavior difference.
  - TEST version `20261028075129` (`trusted_chat_mode_marker`): ledger guards constraint creation with a catalog check; repository candidate uses an unguarded ADD CONSTRAINT. This changes replay safety.
- One additional normalized-text mismatch in the sample (`20261021023530`) was manually reviewed and is formatting/alias compression only; the SQL logic is equivalent.

These are sample findings, not a completed review of all 180 drift entries. Preserve the exact ledger SQL under its historical version when reconciling filenames, and keep any meaningful repository-only edit as a separately reviewed later migration or draft. Do not replace one with the other without checking subsequent migrations and the current live object definition.


## SQL body comparison progress — entries 37–72

Three additional batches (36 entries) were compared against the exact SQL bodies in TEST's `schema_migrations.statements`. Comparison ignores comments and whitespace, followed by manual inspection of every mismatch.

- Entries 37–48: 12/12 equivalent. One query alias differs (`charge.*` versus an unqualified row reference); behavior is equivalent.
- Entries 49–60: 11/12 equivalent. The candidate for `encounter_evaluation_dispatch_queue` additionally executes `CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog`; the TEST ledger body does not. TEST currently has pg_cron 1.6.4 installed, but that does not make the extra statement part of the historical migration. Preserve as a separate prerequisite/change, not as the original migration body.
- Entries 61–72: 10/12 equivalent. Two meaningful candidate-file deltas:
  - TEST version `20261110133736` (`character_ai_profile_organization_queue`): the repository candidate additionally includes `characters.phone_settings` in the payload. This is later behavior and must remain separate from the original ledger body.
  - TEST version `20261110212137` (`story_memory_summary_edit`): the candidate changes the maximum summary length from 10,000 to 1,000 characters and stores cleared summaries as an empty string rather than NULL. This is a behavioral change, not formatting.
- The other mismatches in these batches were manually checked: storage policy relation qualification and equivalent regex literal spelling do not change behavior.

Cumulative reviewed range: first 72 of 180 drift entries. The previously recorded three meaningful differences in entries 1–36 remain; this range adds three more meaningful differences (pg_cron extension prerequisite, phone_settings payload addition, and Story memory summary limit/blank-value change). This is still not a complete review of all drift entries.


## SQL body comparison progress — entries 73–180 (complete filename-drift comparison)

The remaining nine batches (108 entries) were compared with the TEST ledger SQL bodies. All 180 drift entries now have a candidate repository file located by normalized migration name and have been compared at the SQL-body level.

Additional findings after entry 72:

- Entries 73–84: 11/12 SQL bodies match after normalization. The remaining difference is wording in a COMMENT string (`not-applicable` versus `not_applicable`); no executable SQL change.
- Entries 85–96: 12/12 equivalent.
- Entries 97–108: 10/12 equivalent. Two substantive differences:
  - `20261124083844` (`character_worldview_tags_and_construction_scene`): the candidate replaces the TEST ledger's one-time DO block that requeues selected old schedule jobs with a trigger drop/recreate definition. This is not the same migration action.
  - `20261124092533` (recorded name `20261124170000_preserve_jiang_chengyuan_existing_schedule_without_ai`): the ledger cancels a specific pending AI generation job by source hash; the candidate instead updates existing schedule rows' location metadata. Different data operation.
- Entries 109–120: 10/12 equivalent. Two substantive differences:
  - `20261126034250` (`character_profile_runtime_identity_context`): candidate additionally includes `characters.phone_settings` in the generated payload.
  - `20261127081141` (`atomic_author_schedule_editor_save`): candidate coalesces a nullable encounter greeting to an empty string in the saved result; ledger preserves the original nullable value. Candidate also wraps the file in explicit BEGIN/COMMIT.
- Entries 121–132: 11/12 equivalent. `20261207100934` (`group_turn_atomic_suggestions`) candidate changes validation from requiring exactly three suggestions to accepting up to three, and adds a backward-compatible four-argument overload for the completion RPC. This is an API/validation change.
- Entries 133–144: 12/12 equivalent.
- Entries 145–156: 11/12 equivalent. `20261212114812` (`account_deletion_worker_durable_lease`) is a substantial rewrite of the claim-worker RPC: the candidate expands/rewrites the return contract and lease/batch recovery logic. This must be reconciled as a distinct later change, not treated as the historical migration body.
- Entries 157–168: 10/12 equivalent. `20261214234928` (`heartbeat_daily_share_only`) candidate changes the daily progress denominator from 3 to 4 and revises the share-task description. The other mismatch (`20261215043940`) changes only the daily chat task description.
- Entries 169–180: 11/12 equivalent. `20270101045916` (`site_content_banner_read_tracking`) candidate changes the read flag to COALESCE false and changes targeting logic so all-target banners can be returned without a user ID. This is a public-read behavior change.

### Complete 180-entry comparison summary

- 180/180 drift entries were compared to a candidate file found by normalized migration name.
- 166 entries are SQL-equivalent after normalization or were manually confirmed as non-executable/comment-only or equivalent syntax differences.
- 14 entries contain meaningful executable behavior, data-operation, API, or prerequisite differences and must be split into exact historical ledger SQL plus separately reviewed later changes.
- This comparison resolves SQL-body correspondence for the filename-drift set only. It does NOT resolve the 13 embedded-timestamp names, the 30 repository-only migration classification, the missing `profiles`/`characters` foundation, or clean empty-database replay safety.
- Do not bulk rename all 180 files or apply any of them to Production yet. For each of the 14 meaningful differences, first determine whether the candidate change is already represented by a later migration, is reflected in live TEST state, or is an untracked/manual change.


## Live TEST object cross-check after the 180-entry comparison

Read-only catalog/function-definition checks were run against TEST after the file-to-ledger comparison. These checks help distinguish candidate-file drift from behavior already reflected in the live database; they do not establish the exact migration that introduced each live change.

Observed live definitions:

- `public.character_is_not_soft_deleted(uuid)` is currently SECURITY DEFINER. The candidate-file change to SECURITY INVOKER is not reflected in this live function.
- `public.update_story_memory_summary(uuid,integer,text)` currently enforces a 10,000-character total limit and stores a cleared summary as an empty string. The candidate's 1,000-character limit is not reflected; the empty-string behavior is present.
- `public.complete_group_chat_turn(uuid,uuid,jsonb,jsonb,jsonb)` currently requires exactly three suggested replies and exactly three distinct values. The candidate's up-to-three validation is not reflected in this live function. The queried catalog result showed the five-argument overload; no four-argument compatibility overload was returned in that query.
- `public.claim_encounter_evaluation_jobs(integer)` and `public.enqueue_due_encounter_evaluations(integer)` currently include additional retry limits, delayed retries, and settled-charge/evidence consistency checks beyond the earlier ledger bodies. These are live hardening changes and need to be traced to later migrations or manual execution.
- `public.site_content_feed(uuid)` currently contains the candidate behavior for anonymous all-target banners and COALESCE(false) read flags. This behavior is live in TEST, despite the original ledger body being different.
- `public.claim_account_deletion_work_items(integer)` exists in TEST; its live definition should be compared separately with the candidate rewrite before deciding whether the rewrite was applied. Do not infer equivalence from the function name alone.

No database writes were performed during this cross-check.


## Repo-only migration classification started

The first targeted classification is `20270101050000_site_content_publication_timestamp.sql`:

- It is one of the 30 repository-only migration files; it has no matching TEST history entry.
- TEST already has `admin_private.site_content_items.starts_at` and `ends_at`, so the underlying scheduled-publication columns are present.
- TEST's live `public.site_content_feed(uuid)` still uses `created_at` for the returned `at` timestamp and ordering.
- The repo-only migration changes those display timestamps/orderings to `COALESCE(starts_at, created_at)`, preserving legacy records without a start time.
- Therefore this migration's function change is not currently reflected in the live TEST feed. Classify it as a pending TEST behavior change, not as an already-applied migration. It has not been executed in this audit.

This is consistent with the desired admin scheduling model: publication windows are already stored, but the displayed notification/banner timestamp has not yet been switched to the configured publication start.


Additional read-only observations from the repo-only classification pass:

- The live `public.claim_account_deletion_work_items(integer)` definition in TEST still follows the compact claim/recovery implementation recorded in the TEST ledger. The repository candidate file is a substantially expanded rewrite and is not reflected in this live function definition. Keep the rewrite separate until its lease/batch semantics and callers are reconciled.
- The live `public.site_content_feed(uuid)` includes the anonymous all-target banner/read-flag behavior from the banner-read-tracking candidate, but it still returns `created_at` as the display timestamp. This independently confirms that `site_content_publication_timestamp` is a later, still-pending function change.
- The live `public.complete_group_chat_turn(..., jsonb)` continues to enforce exactly three suggested replies; the candidate's relaxed count and compatibility overload are not reflected in the live function body.
- The live `public.character_is_not_soft_deleted(uuid)` remains SECURITY DEFINER, not the candidate's SECURITY INVOKER variant.


## Repo-only migration classification — TEST catalog cross-check (2027-01-02)

All 30 repository-only migration files were read and checked against the live TEST catalog using SELECT-only queries. The classifications below describe current object/function/policy evidence; object existence alone is not proof that every statement in a migration ran. No migration or backfill was executed.

| Repo-only migration | Classification | TEST evidence / remaining issue |
|---|---|---|
| `20261015151500_optimize_rls_auth_initplan_policies` | Reflected | All seven named ownership policies inspected use scalar `(SELECT auth.uid())` predicates for their existing checks. |
| `20261016003000_guard_chat_turn_assistant_upsert` | Reflected | `guard_chat_turn_assistant_insert()` exists and is attached to `chat_messages` as an enabled trigger. |
| `20261017013000_validate_group_name_length_constraint` | Reflected | `chat_groups_name_max_25` exists and is validated. |
| `20261019100000_add_chat_group_pinned` | Reflected | `chat_groups.pinned` exists. |
| `20261020120000_restrict_test_diamond_grant_rpc` | Obsolete / absent | `test_grant_diamonds_200()` is absent. Do not restore a test-only currency-grant endpoint to a production bootstrap. |
| `20261020150000_soft_delete_memory_photo_rpc` | Reflected | `soft_delete_chat_memory_photo(uuid)` exists. |
| `20261021090000_public_character_turn_count` | Reflected / evolved | Public and batch turn-count functions exist; later definitions include broader group/deletion/visibility handling. |
| `20261024170000_fix_owner_nsfw_character_read` | Reflected / evolved | The character SELECT policy exists with owner access and an additional account-archive restriction. |
| `20261024180000_fix_nsfw_public_rpc_age_gate` | Superseded / reflected in later read APIs | Bounded safe comment and turn-count functions exist with owner/public eligibility logic; do not replay the old function bodies over newer implementations. |
| `20261104130000_reconcile_stale_story_chat_turns` | Not reflected / needs decision | The exact `reconcile_stale_story_chat_turns(integer,integer,integer)` routine is absent. Determine whether the recovery path was intentionally replaced before treating it as pending. |
| `20261104140000_restrict_chat_turn_rpc_execution` | Reflected | Reserve/settle/refund RPCs are executable by `service_role`, not `anon` or `authenticated`. |
| `20261106140000_expand_story_phone_events_to_five_fields` | Reflected / evolved | Phone event fields and the bounded event-index/JSON constraints exist; the queue evaluation RPC also exists. |
| `20261111130000_activate_chat_message_write_guards` | Partially reflected | Assistant INSERT and UPDATE guards are enabled and the user-only INSERT policy exists. The timestamp-immutability function/trigger from this file is absent. |
| `20261113040000_retain_cron_job_history_seven_days` | Pending | pg_cron 1.6.4 exists, but the named retention job is absent. This would create a scheduled DELETE job and must be reviewed separately. |
| `20261113050000_allow_existing_chat_character_media_read` | Reflected | Both private read helpers and the existing-session metadata/Storage policy are present. |
| `20261113060000_allow_chat_snapshot_image_storage_reads` | Reflected / evolved | The private Storage helper exists and the archived-chat asset policy is present. Verify exact current helper body before replay; do not layer an older body over it. |
| `20261114130000_add_bounded_character_comment_reads` | Reflected | `get_character_comments_safe_page(uuid,integer,integer)` exists. |
| `20261114200000_batch_character_story_and_encounter_schedule_reads` | Partially reflected | Batch Encounter schedules and existing Story-session lookup exist. `get_latest_owned_character_stories(uuid[])` is absent. |
| `20261115090000_batch_followed_author_latest_characters` | Not reflected / pending | `get_public_author_latest_characters(uuid[])` is absent. |
| `20261116170000_preserve_group_character_avatar_snapshots` | Partially reflected | Group creation and soft-delete RPCs exist, but the migration's `characters_mark_existing_chat_snapshots_offline` trigger is absent. Confirm current function snapshot behavior before deciding whether a later implementation superseded the trigger. |
| `20261116171000_allow_existing_chat_portrait_access` | Not reflected as written / superseded | The current policy with the same display name only covers owner/public eligible reads; it does not contain the migration's exact existing-chat snapshot-path clauses. A separate archived-chat policy exists from the earlier helper migration. |
| `20261116172000_backfill_existing_chat_snapshot_image_paths` | Backfill incomplete / not proven | A read-only check found 63 active single-chat snapshots and 18 active group-member snapshots with empty `imagePath` despite a matching non-empty primary illustration path (81 eligible rows). No backfill was run. |
| `20261120030000_seed_encounter_relationship_state` | Reflected | `create_encounter_session_with_lifecycle(...)` exists. |
| `20261120040000_mark_encounter_ended_when_schedule_closes` | Not reflected / pending decision | The named trigger function and trigger are absent. Check later Encounter lifecycle code before reintroducing this historical metadata update. |
| `20261120151000_atomic_encounter_pause_resume_metadata` | Reflected | `persist_encounter_session_pause_resume_metadata(uuid,uuid,text)` exists. |
| `20261120152000_opt_in_encounter_evaluation_worker_scheduler` | Reflected, intentionally not scheduled | The service-role-only scheduler control function exists. No matching cron job is installed; the migration itself specifies disabled-by-default opt-in behavior. |
| `20261121100000_character_age_as_text` | Reflected | `characters.age` is `text`. |
| `20261122140000_encounter_schedule_natural_locations_and_rain_fallbacks` | Partially reflected | Live schedule validation accepts 1–20-character natural location labels and 8–30-character activity text. The new rain-fallback validation branch from the candidate is absent from the live function body. |
| `20261215153000_update_daily_companion_task_description` | Reflected / superseded | The current task description is present; the live function also uses the later four-task daily denominator. |
| `20270101050000_site_content_publication_timestamp` | Pending | The live feed still orders/displays `created_at`; the publication-start timestamp change is not present. |

### Additional data and scheduler observations

- For the snapshot image-path backfill, 81 active rows currently meet the migration's eligibility predicate but still have an empty `imagePath`. This does not mean every one is necessarily safe to backfill without reviewing the associated character and storage metadata; it does establish that the candidate's backfill effect is not fully reflected.
- The Encounter scheduler control function exists, but no matching cron job is present. This matches its disabled-by-default design and is not a missing migration by itself.
- The cron-history retention extension prerequisite exists, but the named maintenance job does not.
- The classification contains reflected, evolved, partial, pending, absent, and obsolete outcomes. The pending/partial entries must not be bulk-applied: some are old implementations that may need a newly authored forward migration after reviewing current callers and security boundaries.

### Classification conclusion

The 30 repo-only files are now individually classified at the live-catalog level. The highest-priority unresolved items are: (1) the 81 eligible snapshot image-path backfill rows; (2) the missing Story author batch RPC and followed-author batch RPC; (3) the incomplete chat-message timestamp guard; (4) Encounter end-of-schedule metadata behavior and rain-fallback validation; (5) the missing stale-Story reconciliation function; and (6) the pending site-content publication timestamp change. The cron-history retention job is also pending but should be treated as an operational scheduler change, not silently enabled.

All checks in this section were read-only. No TEST or Production data, schema, policy, function, trigger, or cron job was changed.


## Pre-ledger foundation source recovery — follow-up (2027-01-02)

### Repository provenance checks

The two existing draft investigations were re-read, and the earliest identified application commit `79760d81e2d72b73808ac8807c7ec0b75bb61ecf` (2026-10-14, "Connect character editor to Supabase") was inspected through its commit tree.

- The commit already contains application upsert paths for `public.characters` and `public.profiles`; it does not contain SQL/schema source files.
- The commit tree contains no SQL, schema, or Supabase migration path that defines either table.
- The existing provenance investigation records that the first hosted migration `20261015065943 / isolate_character_private_info` assumes both tables exist and that no recorded migration statement creates `public.profiles`.
- The current-state catalog fingerprints in the earlier draft are detailed, but they include columns and policies added by later migrations. They cannot be relabeled as the pre-ledger schema.

### Finding

The original pre-ledger `CREATE TABLE` source for `profiles` and `characters` remains **unrecovered**. The repository history checked so far does not establish the original DDL. A current-state reconstruction would not be historically accurate and would collide with later migrations if placed at the start of the historical chain.

No synthetic baseline was generated in this pass. No migration file was created or applied.

### Correct next artifact

Keep the two replay goals separate:

1. **Historical chain:** blocked until original source is recovered, or a clearly labeled and separately approved pre-ledger reconstruction is designed with a migration-by-migration delta map.
2. **Disposable current-state fixture:** may be generated from a complete schema-only catalog export, outside `supabase/migrations/`, with no application rows and no claim of historical provenance. It must include exact functions/ACLs, policies, triggers, views, constraints, indexes, default privileges, extension assumptions and Storage policies, then pass a fingerprint comparison after disposable replay.

The Supabase MCP tools available in this workflow expose table metadata, migration history, SQL execution and TypeScript type generation, but do not expose a schema-only `pg_dump` artifact. Catalog queries can continue to capture individual objects, but that is not yet a verified full dump. Do not call the fixture complete until the export and replay comparison exist.

### Safety

Only GitHub source/tree reads and a failed read-only catalog query were performed in this follow-up. No hosted database state was changed, no migration was run, and no Production operation was attempted.


## Meaningful 180-entry drift deltas — later-source mapping pass (2027-01-02)

A second source pass searched later repository migrations and checked selected live TEST function definitions. This narrows several differences but does not authorize bulk renames: where a candidate file combines two historical operations, the exact ledger body still needs to be preserved separately from the later change.

| Drifted TEST ledger entry | Candidate-file delta | Later source / live TEST evidence | Current disposition |
|---|---|---|---|
| `20261015153435 harden_character_soft_delete_helper_rpc` | Candidate changes SECURITY DEFINER to SECURITY INVOKER instead of only revoking client EXECUTE. | Live helper remains SECURITY DEFINER. No later source establishing the candidate mode was identified. | Keep exact ledger SQL; candidate security-mode change is not reflected and requires independent security review. |
| `20261021093628 add_character_phone_settings` | Candidate adds a DROP CONSTRAINT IF EXISTS before re-adding the check. | Live column/check exist; this is an idempotence/replay delta, not a schema-state difference. | Preserve exact historical body; treat idempotent rewrite as separate replay-hardening change if desired. |
| `20261028075129 trusted_chat_mode_marker` | Candidate replaces catalog-guarded constraint creation with unguarded ADD CONSTRAINT. | No later migration needed to explain this; the difference is replay safety. | Preserve ledger guard; candidate is not a safe historical substitute. |
| `20261031240000 encounter_evaluation_dispatch_queue` | Candidate adds pg_cron extension creation. | TEST has pg_cron 1.6.4; the extension is a separate prerequisite. | Keep extension prerequisite separate from the historical queue migration. |
| `20261110133736 character_ai_profile_organization_queue` | Candidate adds `characters.phone_settings` to the profile payload. | The later `character_profile_runtime_identity_context` migration also adds this runtime identity context; live profile payload includes `characters.phone_settings`. | Candidate delta is later behavior; do not fold it into the earlier ledger body. |
| `20261110212137 story_memory_summary_edit` | Candidate reduces the limit from 10,000 to 1,000 and changes cleared summary to empty string. | Live function retains 10,000 limit and empty-string clearing. | 1,000 limit is not reflected; separate API change requiring product decision. |
| `20261124083844 character_worldview_tags_and_construction_scene` | Candidate substitutes a trigger drop/recreate for a one-time job requeue DO block. | Later migration `20261124160000_character_worldview_tags_and_construction_scene.sql` explicitly installs the worldview-aware trigger. | Split the historical requeue action from the later trigger definition; candidate is a squashed later state. |
| `20261124092533 preserve_jiang_chengyuan_existing_schedule_without_ai` | Candidate updates location metadata instead of cancelling one specific pending AI job by source hash. | Later `20261124180000_map_jiang_chengyuan_existing_venues_without_ai.sql` performs the location-key mapping; the 20261124170000 ledger entry preserves the targeted cancellation. | Keep both as distinct ordered operations; candidate must not replace the cancellation ledger body. |
| `20261126034250 character_profile_runtime_identity_context` | Candidate adds phone_settings to profile source payload. | Live `character_profile_source_payload(uuid,uuid)` contains `characters.phone_settings`; this is the expected runtime identity context. | Candidate behavior is reflected live; verify the exact later ledger source before any file alignment. |
| `20261127081141 atomic_author_schedule_editor_save` | Candidate coalesces nullable greeting to empty string and adds explicit transaction wrapper. | Live editor function coalesces `encounter_greeting` to empty string. | Behavior is reflected live; transaction wrapper is a source/replay formatting concern to compare before alignment. |
| `20261207100934 group_turn_atomic_suggestions` | Candidate relaxes exactly-three validation to up-to-three and adds a four-argument overload. | Later repo migration `20261207110000_group_turn_atomic_suggestions.sql` exists, but live TEST exposes only the five-argument overload and still requires exactly three suggestions. | Candidate relaxation is not reflected live; inspect exact ledger ordering and do not add the overload based only on the later filename. |
| `20261212114812 account_deletion_worker_durable_lease` | Candidate substantially rewrites the claim-worker lease/recovery contract. | Later source `20261212190000_account_deletion_worker_durable_lease.sql` exists; live claim RPC still matches the compact ledger implementation. | Candidate rewrite is not reflected in live TEST. Keep worker execution disabled; reconcile durable-lease migration as its own change. |
| `20261214234928 heartbeat_daily_share_only` | Candidate changes the daily progress denominator from 3 to 4 and revises share-task text. | Later migration `20261215103000_fix_heartbeat_daily_progress_denominator.sql` explicitly changes the denominator; live TEST has the later task description, but the current function check still needs exact denominator inspection. | Split denominator fix from original daily-share migration; do not attribute it to the earlier ledger entry. |
| `20270101045916 site_content_banner_read_tracking` | Candidate changes COALESCE/read targeting behavior. | Later ledger-restored migration `20270101045921_site_content_public_banner_visibility.sql` contains the public banner visibility implementation; live feed includes anonymous all-target banners and read-state COALESCE behavior. | Candidate reflects later public-visibility behavior; keep the two recorded ledger steps distinct. |

### Follow-up query results

- Live `character_profile_source_payload(uuid,uuid)` includes `characters.phone_settings`.
- Live `replace_character_schedules_from_editor(uuid,jsonb)` coalesces nullable `encounter_greeting` to an empty string.
- Live group completion has only the five-argument overload; no four-argument compatibility overload was found.
- Live `site_content_feed(uuid)` still uses `created_at`, not `starts_at`, for feed timestamps.
- The named Encounter evaluation cron command was not found in the current `cron.job` table.

The 14 differences are now mapped to exact later sources or explicitly marked as unresolved/security/replay decisions. The map is provenance guidance only; no migration file has been renamed, overwritten, applied or marked applied as part of this pass.


## 2027-01-02 follow-up — exact 14-entry ledger archive and TEST/PRODUCTION baseline capture

### Exact ledger evidence for the 14 meaningful SQL differences

- Queried the exact TEST `supabase_migrations.schema_migrations.statements` rows for all 14 meaningful-difference entries, including the embedded-name entry `20261124092533`.
- Preserved all 14 exact ledger entries, with their recorded versions, names, and statement arrays, in `supabase/drafts/schema-baseline-2027-01-02/14-ledger-exact-statements.json`.
- This JSON is a provenance archive only. It is not in `supabase/migrations/`, is not an executable migration, and does not itself resolve the source-file split.
- The 14 differences have been mapped to later sources/live evidence in the previous section. The remaining work is to create or verify the canonical historical SQL files and separately retain any later behavior as its own reviewed forward migration. No existing migration file was overwritten or renamed in this pass.

### TEST metadata capture

A read-only metadata snapshot was started under `supabase/drafts/schema-baseline-2027-01-02/`. It contains no application row contents. Captured categories include:

- verbose table/column metadata and RLS-enabled flags;
- installed extension metadata;
- 266 function definitions from `public`, `private`, and `admin_private` (secret-pattern scan found no matches for the checked key/token formats);
- 115 policies across `public`, `private`, `admin_private`, and `storage`;
- 79 non-internal triggers in those schemas;
- 329 indexes and 728 constraints in those schemas;
- 1 view definition in the captured application schemas;
- table grants and routine grants;
- default ACL metadata, schema owners/ACLs, schema privilege expansion;
- 5 sequences, custom-type query result (0 rows), 8 cron job metadata/commands (checked secret-pattern scan: no matches), and 3 Storage bucket configuration records.

These are catalog snapshots, not yet a complete executable schema-only dump. In particular, the export still needs an independent completeness review for object types and Supabase-managed prerequisites, and must be converted into a disposable fixture/replay artifact. Do not call the baseline complete or replay-safe yet.

### Production comparison — read-only

Project refs checked:
- TEST: `ouyewoagbmtqehbofrje`
- PRODUCTION: `wjlypezpyhyaszqzckmq`

Results:
- TEST migration history: 343 entries.
- PRODUCTION migration history: 0 entries.
- TEST verbose table inventory: 163 table records across exposed and managed schemas.
- PRODUCTION verbose table inventory: 41 managed/system table records; no `public.*` application tables were returned.
- PRODUCTION project status: `ACTIVE_HEALTHY`, PostgreSQL 17.12.
- PRODUCTION installed extensions include only the initial platform set observed in the snapshot; TEST has additional installed extensions including `pg_cron`, `pg_net`, `pg_stat_statements`, and `uuid-ossp` among the captured set.

Conclusion: PRODUCTION is currently an uninitialized POYOZZ application database, not a database with a drifted copy of the TEST migration history. A normal TEST-vs-PRODUCTION object diff is therefore not meaningful yet. The next Production work is a controlled bootstrap design and prerequisite review, not an attempt to align 343 TEST migrations blindly. No Production schema or data was changed.

### Safety and next gates

- All Supabase calls in this follow-up were read-only metadata/catalog reads.
- No migration was applied, marked applied, renamed, or deleted.
- No Production schema, users, wallet data, Storage objects, or DNS settings were changed.
- Before Production bootstrap: finish canonical 14-entry source split; review all captured schema categories for completeness; generate a clean disposable current-state fixture; replay it on a disposable database and compare schema fingerprints; then design a separately reviewed Production bootstrap path. Production execution remains gated on explicit approval.


## 2027-01-02 correction — distinguish repository candidates from TEST-applied later migrations

A follow-up query searched the actual TEST migration ledger for later definitions and corrected several source labels in the earlier drift map:

- The worldview trigger candidate file `20261124160000_character_worldview_tags_and_construction_scene.sql` is a repository candidate, not a matching TEST ledger entry. The current TEST trigger inventory did not show a corresponding worldview trigger, and the function-name search found no matching worldview/construction trigger function. It must remain unverified/pending; do not describe it as already applied.
- The Jiang Chenyuan venue mapping has a separate TEST ledger entry at version `20261124093950`, recorded name `20261124180000_map_jiang_chengyuan_existing_venues_without_ai`. The exact historical preservation/cancellation entry is `20261124092533`.
- The later TEST-applied phone-settings payload source is `20261217041735_character_profile_source_payload_registry_sync`. This is the source for the phone_settings payload reflected in the live profile source function; do not attribute it to the earlier queue migration.
- The nullable greeting coalesce is separately recorded at `20261127081328_normalize_nullable_greeting_in_schedule_editor_save`.
- The daily progress denominator correction is separately recorded at `20261214234951_fix_heartbeat_daily_progress_denominator`; this is the actual TEST ledger version, not the similarly named repository timestamp mentioned in the earlier mapping.
- Public banner visibility is separately recorded at `20270101045921_site_content_public_banner_visibility`.
- The repository candidates `20261207110000_group_turn_atomic_suggestions.sql` and `20261212190000_account_deletion_worker_durable_lease.sql` are not later TEST ledger entries. Live TEST still requires exactly three group suggestions and exposes only the five-argument completion function; the live account-deletion claim function remains the compact ledger implementation. Treat both candidates as un-applied proposals until separately reviewed.
- The 1,000-character story-summary limit candidate and the SECURITY INVOKER helper candidate are not reflected in the inspected live TEST definitions and have no later applied ledger source identified in this pass.

The full candidate-to-ledger disposition is maintained in `supabase/drafts/schema-baseline-2027-01-02/14-drift-source-split-register.md`. This correction supersedes any wording above that described a repository-only candidate as a later TEST-applied migration.
