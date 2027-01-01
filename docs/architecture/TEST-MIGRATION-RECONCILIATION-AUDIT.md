# TEST Migration Reconciliation Audit

Audit date: 2027-01-01 (Asia/Taipei)  
Repository: `elmjp1990-ux/my-ai-roleplay`  
Branch: `feature/admin-rbac-foundation`  
Audited branch HEAD: `d784827b12ca8a7ec1abbf3c932120ee89fa2446`  
TEST project ref: `ouyewoagbmtqehbofrje`

## Counts

- TEST migration history: 343 entries.
- SQL migration files in the current audited branch: 371.
- All 343 TEST entries now match a repository migration filename after removing repeated leading timestamp prefixes from the migration name.
- 0 TEST entries remain without a matching repository migration filename.
- 31 repository migration files do not have an exact normalized name match in TEST migration history.

These are filename/name reconciliation counts only. They do **not** prove that the SQL changes are missing: some may have been renamed, consolidated, replaced, or applied manually. Each unmatched item requires SQL-level review.

## TEST history entries without exact normalized filename match

None. All 343 applied TEST migration names now have matching SQL files in the branch. The 62 previously unmatched entries were restored from the applied TEST ledger; see the provenance section below.

## Repository files without exact normalized TEST history name

```text
20261015151500 optimize_rls_auth_initplan_policies
20261015_chara character_soft_delete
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

Four malformed, timestamp-less copies of migrations already present under valid timestamped filenames were removed from this branch:
- `20261015_chat_session_character_access.sql`
- `20261015_chat_turn_transaction_functions.sql`
- `20261015_chat_turn_ledger_idempotency.sql`
- `20261015_fix_reserve_chat_turn_conflict_target.sql`

The remaining branch has five duplicate version-prefix groups:
- `20261015151500` (2 files)
- `20261020120000` (2 files)
- `20261023120000` (2 files)
- `20261024170000` (2 files)
- `20261031120000` (3 files)

One malformed migration filename remains: `20261015_character_soft_delete.sql`. Its header explicitly says it was manually applied in the Supabase SQL Editor. A read-only check confirms the live TEST schema contains its key columns/functions/trigger, although later migrations changed the related policy. This manual SQL must be represented in the clean production baseline without blindly replaying it as a historical migration.

No exact duplicate logical migration names remain after removing the four malformed copies. The duplicate version groups still need reconciliation; some files already match a different applied TEST version by migration name, while others are not present in TEST migration history.

Do not simply rename and apply them: a rename changes migration identity and can create duplicate schema operations.

## Restored migration SQL from the TEST ledger

On 2027-01-01, all 62 previously unmatched TEST migration SQL bodies were read from the existing `supabase_migrations.schema_migrations.statements` ledger using SELECT-only queries. The 62 files were added in one Git commit under their exact recorded version and name. The SQL bodies are the ledger's stored statements; original source comments and formatting are not guaranteed, and embedded historical comments may be stale. The recovered set includes the proactive messaging/calendar worker migrations and admin automation/site-content migrations from late December and January.

No migration was executed or marked applied during recovery. No TEST or PRODUCTION database state was changed. Secret-pattern, Vault-secret-call, email-address, UUID-literal, and direct Auth/profile/wallet seed-insert scans found no suspicious content in the recovered statements.

## Foundational schema and later direct-SQL provenance

Existing investigation documents in this repository already establish an additional replay blocker:

- `supabase/drafts/characters-baseline-provenance-2026-11-02.md` records that the earliest tracked migration, `20261015065943 / isolate_character_private_info`, assumes both `public.characters` and `public.profiles` already exist.
- That migration creates `character_private_info`, moves private fields, and does not create either base table.
- The same investigation found no tracked migration that creates the original `public.characters` or `public.profiles` tables.
- `supabase/drafts/synthetic-disposable-baseline-design-2026-11-02.md` explicitly warns against inventing an original baseline from current state and calling it historical truth.

The malformed `20261015_character_soft_delete.sql` file also says it was manually applied through the Supabase SQL Editor. A read-only catalog check on current TEST confirms its main effects exist: `characters.deleted_at`, `characters.deletion_reason`, `soft_delete_character()`, `character_is_not_soft_deleted()`, and the soft-delete restore trigger. The specific policy from that old SQL is no longer present under its original name, indicating later policy changes. The original SQL must be treated as a historical manual change, not blindly replayed as-is.

The 13 proactive-message / calendar-worker migration SQL bodies from 2026-12-29 were included in the 62 recovered ledger entries. Their exact SQL statement bodies are now tracked, though their historical comments may be stale.

Consequently, the current synthetic CI replay is useful for testing selected isolated migrations against a synthetic schema, but it is not evidence that the complete hosted TEST schema can be recreated from the repository's migration folder alone.

## Required next review


1. Fetch and inspect SQL for all 62 TEST-only name mismatches and all 32 repository-only name mismatches.
2. For each, classify as exact rename, equivalent replacement, consolidated migration, already-manually-applied SQL, intentionally unapplied change, or genuinely missing SQL.
3. Inspect all duplicate version/name groups and decide which migration is canonical.
4. Compare live TEST schema (tables, columns, constraints, indexes, RLS, grants, functions, triggers, extensions, storage policies and scheduled jobs) with the resulting repository replay.
5. Produce a clean, reproducible baseline and test it against a disposable empty database.
6. Only after a successful replay and review may migrations be applied to PRODUCTION.

## Safety

No database was modified during this audit. No migration was applied or marked as applied. Production remains empty. TEST remains unchanged. Do not deploy to PRODUCTION, alter DNS, or copy TEST user data as part of this reconciliation.
