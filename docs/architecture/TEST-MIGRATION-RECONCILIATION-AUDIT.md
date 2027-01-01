# TEST Migration Reconciliation Audit

Audit date: 2027-01-01 (Asia/Taipei)  
Repository: `elmjp1990-ux/my-ai-roleplay`  
Branch: `feature/admin-rbac-foundation`  
Audited branch HEAD: `c5c9ca8ce160edbd573cf7490728ecadd8a1ef1e`  
TEST project ref: `ouyewoagbmtqehbofrje`

## Counts

- TEST migration history: 343 entries.
- SQL migration files in the current audited branch: 309.
- 281 TEST entries match a repository migration filename after removing repeated leading timestamp prefixes from the migration name.
- 62 TEST entries do not have an exact normalized filename match in the repository.
- 31 repository migration files do not have an exact normalized name match in TEST migration history.

These are filename/name reconciliation counts only. They do **not** prove that the SQL changes are missing: some may have been renamed, consolidated, replaced, or applied manually. Each unmatched item requires SQL-level review.

## TEST history entries without exact normalized filename match

```text
20261015083812 harden_handle_new_user_trigger
20261015101628 wallet_chat_turn_charging
20261015150143 add_missing_foreign_key_indexes
20261016091809 enforce_shared_group_scene_mode
20261016093844 validate_shared_group_scene_mode_constraint
20261016100806 allow_users_to_read_own_chat_turn_charges
20261016102307 grant_select_chat_turn_charges_authenticated
20261016103434 restrict_group_creation_to_shared_scene
20261016103450 harden_shared_scene_input_validation
20261016104121 require_public_approved_characters_for_groups
20261016104703 remove_character_review_approval_gate
20261016112636 restrict_private_character_reads
20261016112651 restrict_story_reads_to_public_characters
20261016140139 limit_chat_group_name_to_25_chars
20261018015010 add_group_player_persona_and_world_character
20261018083612 character_comments_cloud_rls
20261018083915 secure_comment_likes_visibility
20261018084032 tighten_comment_mutation_permissions
20261018084237 restrict_comment_table_grants
20261018090441 secure_whisper_comment_redaction
20261018090505 fix_whisper_safe_reads_and_reply_policy
20261018090614 harden_whisper_redaction_deleted_content
20261018090636 fix_anonymous_whisper_redaction
20261018103025 profiles_insert_own_row_rls_fix
20261018103253 wallet_ledger_character_name_lookup
20261018103858 persist_persona_presets_on_profiles
20261018115226 add_profile_birthdate
20261019123547 create_private_personax_memory_photo_storage
20261020054843 fix_memory_album_mutation_permissions_and_group_storage_policy
20261020061836 secure_memory_photo_soft_delete_rpc
20261022064137 author_follow_tracking
20261022065558 character_nsfw_workplace_warning
20261022072751 grant_public_profile_columns_select
20261022072918 secure_public_profiles_and_restore_profile_reads
20261022073159 limit_public_profiles_view_to_select_only
20261023092523 restrict_postgres_public_sequence_defaults
20261023092715 revoke_anon_public_sequence_access
20261023111142 guard_whisper_thread_cycles
20261023112911 allow_anon_rls_whisper_helper
20261024050120 revoke_direct_profile_writes
20261109214825 expand_story_phone_events_to_eight_fields
20261118083404 20261118170000_character_profile_worker_timeout_observability
20261121040852 character_age_as_text_trigger_safe
20261125133740 encounter_schedule_location_description_limit_20
20261212010059 guard_background_workers_for_pending_account_deletion
20261217041735 character_profile_source_payload_registry_sync
20261229234250 20261227100000_proactive_message_job_ledger
20261229234253 20261227110000_claim_proactive_message_jobs
20261229234257 20261227120000_proactive_calendar_event_templates
20261229234300 20261227130000_finalize_proactive_message_job
20261229234303 20261227140000_resolve_proactive_birthday_from_profile
20261229234306 20261227150000_proactive_frequency_policy
20261229234309 20261227160000_seed_proactive_calendar_message_templates
20261229234312 20261227170000_guard_missing_taiwan_calendar_table
20261229234316 20261227180000_proactive_calendar_candidate_scan
20261229234319 20261227190000_seed_relationship_checkin_templates
20261229234326 20261227200000_schedule_proactive_message_worker
20261229234330 20261227210000_cancel_proactive_jobs_on_archive
20261229234332 20261227220000_proactive_personality_trait_normalizer
20261230000248 20261230100000_proactive_message_send_flag_from_vault
20261231185330 admin_automation_center_foundation
20270101045921 site_content_public_banner_visibility
```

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

## Foundational schema and later direct-SQL provenance

Existing investigation documents in this repository already establish an additional replay blocker:

- `supabase/drafts/characters-baseline-provenance-2026-11-02.md` records that the earliest tracked migration, `20261015065943 / isolate_character_private_info`, assumes both `public.characters` and `public.profiles` already exist.
- That migration creates `character_private_info`, moves private fields, and does not create either base table.
- The same investigation found no tracked migration that creates the original `public.characters` or `public.profiles` tables.
- `supabase/drafts/synthetic-disposable-baseline-design-2026-11-02.md` explicitly warns against inventing an original baseline from current state and calling it historical truth.

The malformed `20261015_character_soft_delete.sql` file also says it was manually applied through the Supabase SQL Editor. A read-only catalog check on current TEST confirms its main effects exist: `characters.deleted_at`, `characters.deletion_reason`, `soft_delete_character()`, `character_is_not_soft_deleted()`, and the soft-delete restore trigger. The specific policy from that old SQL is no longer present under its original name, indicating later policy changes. The original SQL must be treated as a historical manual change, not blindly replayed as-is.

The TEST migration history also includes 13 proactive-message / calendar-worker entries from 2026-12-29 whose normalized migration names have no matching SQL file in the current branch. Exact identifier searches did not locate those migration SQL sources. Their current schema effects and source SQL need recovery or a reviewed current-state baseline.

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
