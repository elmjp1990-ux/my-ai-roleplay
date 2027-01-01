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
