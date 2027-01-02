# TEST migration ledger ↔ repository manifest — 2027-01-02

**READ-ONLY RECONCILIATION. NOT AN EXECUTABLE MIGRATION PLAN.**

Repository: `elmjp1990-ux/my-ai-roleplay`  
Repository tree commit: `9b8db412c0cdf542fddf152196d247d5525e1608`  
TEST Supabase project: `ouyewoagbmtqehbofrje`  
Method: current TEST migration ledger listing + recursive GitHub main tree; names normalized by stripping one or more leading timestamp prefixes. No migration SQL was executed and no migration history was changed.

## Summary

- TEST migration ledger records: **347**
- Repository `supabase/migrations/*.sql` files: **298**
- Exact version + normalized name matches: **83**
- Same normalized name, different version prefix: **185**
- Ledger names with no matching migration filename: **79**
- Repository migration files whose normalized name is absent from the ledger: **30**
- Duplicate repository version-prefix groups: **6**
- Duplicate normalized ledger-name groups: **4**

**Important:** “NO NAME MATCH” and “REPO-ONLY” are filename/ledger comparisons only. They do not prove that a SQL source is irretrievably missing or that a repository file is unapplied. Some source references may exist under `supabase/drafts/`, current-state snapshots, prior branches, GitHub history, or Supabase SQL Editor history. “NAME MATCH / VERSION DRIFT” does not prove SQL content equivalence. Every mapping requires source/content and live-object verification before any rename, removal, repair, or replay.

## Ledger mapping

| Ledger version | Ledger name | Matching repo file(s) | Status |
|---|---|---|---|
| 20261015065943 | `isolate_character_private_info` | `20261016004515_isolate_character_private_info.sql` | NAME MATCH / VERSION DRIFT |
| 20261015083242 | `make_account_deletion_archive_idempotent` | `20261015083242_make_account_deletion_archive_idempotent.sql` | EXACT VERSION + NAME |
| 20261015083812 | `harden_handle_new_user_trigger` | — | NO NAME MATCH |
| 20261015084226 | `allow_safe_recovery_before_deletion_processing` | `20261015084226_allow_safe_recovery_before_deletion_processing.sql` | EXACT VERSION + NAME |
| 20261015101628 | `wallet_chat_turn_charging` | — | NO NAME MATCH |
| 20261015130752 | `chat_session_character_access` | `20261015130752_chat_session_character_access.sql`<br>`20261015_chat_session_character_access.sql` | EXACT VERSION + NAME |
| 20261015133300 | `chat_turn_transaction_functions` | `20261015133300_chat_turn_transaction_functions.sql`<br>`20261015_chat_turn_transaction_functions.sql` | EXACT VERSION + NAME |
| 20261015134109 | `chat_turn_ledger_idempotency` | `20261015134109_chat_turn_ledger_idempotency.sql`<br>`20261015_chat_turn_ledger_idempotency.sql` | EXACT VERSION + NAME |
| 20261015141259 | `group_chat_core_schema` | `20261015141259_group_chat_core_schema.sql` | EXACT VERSION + NAME |
| 20261015141609 | `group_chat_mock_turns` | `20261015141609_group_chat_mock_turns.sql` | EXACT VERSION + NAME |
| 20261015141936 | `group_chat_group_activity` | `20261015141936_group_chat_group_activity.sql` | EXACT VERSION + NAME |
| 20261015145637 | `fix_reserve_chat_turn_conflict_target` | `20261015145637_fix_reserve_chat_turn_conflict_target.sql`<br>`20261015_fix_reserve_chat_turn_conflict_target.sql` | EXACT VERSION + NAME |
| 20261015150134 | `guard_pending_deletion_group_activity` | `20261015150500_guard_pending_deletion_group_activity.sql` | NAME MATCH / VERSION DRIFT |
| 20261015150143 | `add_missing_foreign_key_indexes` | — | NO NAME MATCH |
| 20261015151600 | `freeze_group_access_pending_deletion` | `20261015151500_freeze_group_access_pending_deletion.sql` | NAME MATCH / VERSION DRIFT |
| 20261015151939 | `limit_deletion_archive_execution` | `20261015163000_limit_deletion_archive_execution.sql` | NAME MATCH / VERSION DRIFT |
| 20261015153429 | `freeze_pending_account_character_writes` | `20261015170000_freeze_pending_account_character_writes.sql` | NAME MATCH / VERSION DRIFT |
| 20261015153435 | `harden_character_soft_delete_helper_rpc` | `20261015153500_harden_character_soft_delete_helper_rpc.sql` | NAME MATCH / VERSION DRIFT |
| 20261015154311 | `restore_account_deletion_grace_period` | `20261015180000_restore_account_deletion_grace_period.sql` | NAME MATCH / VERSION DRIFT |
| 20261015154925 | `restore_test_account_deletion_five_minute_grace_period` | `20261015190000_restore_test_account_deletion_five_minute_grace_period.sql` | NAME MATCH / VERSION DRIFT |
| 20261016004515 | `isolate_character_private_info` | `20261016004515_isolate_character_private_info.sql` | EXACT VERSION + NAME |
| 20261016091809 | `enforce_shared_group_scene_mode` | — | NO NAME MATCH |
| 20261016093844 | `validate_shared_group_scene_mode_constraint` | — | NO NAME MATCH |
| 20261016100806 | `allow_users_to_read_own_chat_turn_charges` | — | NO NAME MATCH |
| 20261016102307 | `grant_select_chat_turn_charges_authenticated` | — | NO NAME MATCH |
| 20261016103434 | `restrict_group_creation_to_shared_scene` | — | NO NAME MATCH |
| 20261016103450 | `harden_shared_scene_input_validation` | — | NO NAME MATCH |
| 20261016104121 | `require_public_approved_characters_for_groups` | — | NO NAME MATCH |
| 20261016104703 | `remove_character_review_approval_gate` | — | NO NAME MATCH |
| 20261016112636 | `restrict_private_character_reads` | — | NO NAME MATCH |
| 20261016112651 | `restrict_story_reads_to_public_characters` | — | NO NAME MATCH |
| 20261016140139 | `limit_chat_group_name_to_25_chars` | — | NO NAME MATCH |
| 20261017010838 | `preserve_group_history_on_character_delete` | `20261017010838_preserve_group_history_on_character_delete.sql` | EXACT VERSION + NAME |
| 20261017010841 | `account_deletion_grace_period_config` | `20261017010841_account_deletion_grace_period_config.sql` | EXACT VERSION + NAME |
| 20261017010847 | `account_deletion_worker` | `20261017010847_account_deletion_worker.sql` | EXACT VERSION + NAME |
| 20261017035145 | `guard_group_mock_turn_during_deletion` | `20261017035145_guard_group_mock_turn_during_deletion.sql` | EXACT VERSION + NAME |
| 20261017040730 | `guard_snapshot_sync_during_deletion` | `20261017040730_guard_snapshot_sync_during_deletion.sql` | EXACT VERSION + NAME |
| 20261017100648 | `chat_turn_existing_retry_recovery_order` | `20261017100648_chat_turn_existing_retry_recovery_order.sql` | EXACT VERSION + NAME |
| 20261018005752 | `persist_group_speaker_snapshot` | `20261018005752_persist_group_speaker_snapshot.sql` | EXACT VERSION + NAME |
| 20261018005846 | `allow_snapshotted_group_speaker_without_character_fk` | `20261018005846_allow_snapshotted_group_speaker_without_character_fk.sql` | EXACT VERSION + NAME |
| 20261018015010 | `add_group_player_persona_and_world_character` | — | NO NAME MATCH |
| 20261018015631 | `guard_character_rpcs_during_deletion` | `20261018015631_guard_character_rpcs_during_deletion.sql` | EXACT VERSION + NAME |
| 20261018083612 | `character_comments_cloud_rls` | — | NO NAME MATCH |
| 20261018083915 | `secure_comment_likes_visibility` | — | NO NAME MATCH |
| 20261018084032 | `tighten_comment_mutation_permissions` | — | NO NAME MATCH |
| 20261018084237 | `restrict_comment_table_grants` | — | NO NAME MATCH |
| 20261018090441 | `secure_whisper_comment_redaction` | — | NO NAME MATCH |
| 20261018090505 | `fix_whisper_safe_reads_and_reply_policy` | — | NO NAME MATCH |
| 20261018090614 | `harden_whisper_redaction_deleted_content` | — | NO NAME MATCH |
| 20261018090636 | `fix_anonymous_whisper_redaction` | — | NO NAME MATCH |
| 20261018103025 | `profiles_insert_own_row_rls_fix` | — | NO NAME MATCH |
| 20261018103253 | `wallet_ledger_character_name_lookup` | — | NO NAME MATCH |
| 20261018103858 | `persist_persona_presets_on_profiles` | — | NO NAME MATCH |
| 20261018115226 | `add_profile_birthdate` | — | NO NAME MATCH |
| 20261018150329 | `test_grant_diamonds_200_once` | `20261018150500_test_grant_diamonds_200_once.sql` | NAME MATCH / VERSION DRIFT |
| 20261018151424 | `daily_checkin_silver_reward_cycle` | `20261018162000_daily_checkin_silver_reward_cycle.sql` | NAME MATCH / VERSION DRIFT |
| 20261019123547 | `create_private_personax_memory_photo_storage` | — | NO NAME MATCH |
| 20261020014442 | `limit_public_profile_select_columns` | `20261020014442_limit_public_profile_select_columns.sql` | EXACT VERSION + NAME |
| 20261020015530 | `revoke_anonymous_profile_writes` | `20261020015530_revoke_anonymous_profile_writes.sql` | EXACT VERSION + NAME |
| 20261020022052 | `get_own_private_profile_data` | `20261020022052_get_own_private_profile_data.sql` | EXACT VERSION + NAME |
| 20261020045948 | `unified_memory_album` | `20261020120000_unified_memory_album.sql` | NAME MATCH / VERSION DRIFT |
| 20261020050258 | `memory_album_fk_indexes` | `20261020123000_memory_album_fk_indexes.sql` | NAME MATCH / VERSION DRIFT |
| 20261020052245 | `memory_album_owner_updates` | `20261020140000_memory_album_owner_updates.sql` | NAME MATCH / VERSION DRIFT |
| 20261020054843 | `fix_memory_album_mutation_permissions_and_group_storage_policy` | — | NO NAME MATCH |
| 20261020061836 | `secure_memory_photo_soft_delete_rpc` | — | NO NAME MATCH |
| 20261020132412 | `group_background_unified_album` | `20261020132412_group_background_unified_album.sql` | EXACT VERSION + NAME |
| 20261021023530 | `include_group_turns_in_character_counts` | `20261021110000_include_group_turns_in_character_counts.sql` | NAME MATCH / VERSION DRIFT |
| 20261021044230 | `allow_group_owner_edit_message_content` | `20261021044230_allow_group_owner_edit_message_content.sql` | EXACT VERSION + NAME |
| 20261021051029 | `group_message_soft_delete` | `20261021050000_group_message_soft_delete.sql` | NAME MATCH / VERSION DRIFT |
| 20261021062949 | `allow_group_message_soft_delete` | `20261021060000_allow_group_message_soft_delete.sql` | NAME MATCH / VERSION DRIFT |
| 20261021093628 | `add_character_phone_settings` | `20261021100000_add_character_phone_settings.sql` | NAME MATCH / VERSION DRIFT |
| 20261022055143 | `create_group_sweet_diary_cloud_sync` | `20261022130000_create_group_sweet_diary_cloud_sync.sql` | NAME MATCH / VERSION DRIFT |
| 20261022055439 | `index_group_sweet_diary_owner` | `20261022130100_index_group_sweet_diary_owner.sql` | NAME MATCH / VERSION DRIFT |
| 20261022064137 | `author_follow_tracking` | — | NO NAME MATCH |
| 20261022065558 | `character_nsfw_workplace_warning` | — | NO NAME MATCH |
| 20261022072751 | `grant_public_profile_columns_select` | — | NO NAME MATCH |
| 20261022072918 | `secure_public_profiles_and_restore_profile_reads` | — | NO NAME MATCH |
| 20261022073159 | `limit_public_profiles_view_to_select_only` | — | NO NAME MATCH |
| 20261022094147 | `delete_chat_group_with_related_data` | `20261022094147_delete_chat_group_with_related_data.sql` | EXACT VERSION + NAME |
| 20261022094349 | `delete_chat_session_content` | `20261022094349_delete_chat_session_content.sql` | EXACT VERSION + NAME |
| 20261022173642 | `secure_character_turn_count_visibility` | `20261022173642_secure_character_turn_count_visibility.sql` | EXACT VERSION + NAME |
| 20261022175412 | `sync_group_character_snapshots_on_delete_and_update` | `20261022175412_sync_group_character_snapshots_on_delete_and_update.sql` | EXACT VERSION + NAME |
| 20261022180019 | `backfill_deleted_character_chat_snapshots` | `20261023013000_backfill_deleted_character_chat_snapshots.sql` | NAME MATCH / VERSION DRIFT |
| 20261022180206 | `secure_public_profiles_invoker_and_column_grants` | `20261023014500_secure_public_profiles_invoker_and_column_grants.sql` | NAME MATCH / VERSION DRIFT |
| 20261022182628 | `save_my_profile_owner_checked_rpc` | `20261023030000_save_my_profile_owner_checked_rpc.sql` | NAME MATCH / VERSION DRIFT |
| 20261022185425 | `exclude_deleted_group_messages_from_turn_counts` | `20261023120000_exclude_deleted_group_messages_from_turn_counts.sql` | NAME MATCH / VERSION DRIFT |
| 20261022233024 | `fix_group_memory_photo_storage_read_policy` | `20261022233024_fix_group_memory_photo_storage_read_policy.sql` | EXACT VERSION + NAME |
| 20261023012000 | `group_chat_billing_per_character` | `20261023012000_group_chat_billing_per_character.sql` | EXACT VERSION + NAME |
| 20261023035710 | `group_chat_billing_per_character` | `20261023012000_group_chat_billing_per_character.sql` | NAME MATCH / VERSION DRIFT |
| 20261023092154 | `restrict_public_default_privileges` | `20261023040000_restrict_public_default_privileges.sql` | NAME MATCH / VERSION DRIFT |
| 20261023092523 | `restrict_postgres_public_sequence_defaults` | — | NO NAME MATCH |
| 20261023092715 | `revoke_anon_public_sequence_access` | — | NO NAME MATCH |
| 20261023095003 | `exclude_deleted_chat_from_character_turn_counts` | `20261023095003_exclude_deleted_chat_from_character_turn_counts.sql` | EXACT VERSION + NAME |
| 20261023104741 | `protect_whisper_reply_direct_select` | `20261023120000_protect_whisper_reply_direct_select.sql` | NAME MATCH / VERSION DRIFT |
| 20261023111142 | `guard_whisper_thread_cycles` | — | NO NAME MATCH |
| 20261023112911 | `allow_anon_rls_whisper_helper` | — | NO NAME MATCH |
| 20261023122555 | `fix_safe_comment_rpc_whisper_ancestry` | `20261023123000_fix_safe_comment_rpc_whisper_ancestry.sql` | NAME MATCH / VERSION DRIFT |
| 20261024002459 | `guard_memory_photo_delete_during_pending_account_deletion` | `20261024002459_guard_memory_photo_delete_during_pending_account_deletion.sql` | EXACT VERSION + NAME |
| 20261024050120 | `revoke_direct_profile_writes` | — | NO NAME MATCH |
| 20261024061142 | `fix_whisper_reply_ancestry_authorization` | `20261024090000_fix_whisper_reply_ancestry_authorization.sql` | NAME MATCH / VERSION DRIFT |
| 20261024073819 | `character_nsfw_terms_and_age_gate` | `20261024153000_character_nsfw_terms_and_age_gate.sql` | NAME MATCH / VERSION DRIFT |
| 20261024073923 | `character_avatar_video_storage` | `20261024154000_character_avatar_video_storage.sql` | NAME MATCH / VERSION DRIFT |
| 20261024074821 | `fix_character_nsfw_rls_and_video_read` | `20261024160000_fix_character_nsfw_rls_and_video_read.sql` | NAME MATCH / VERSION DRIFT |
| 20261024074938 | `enforce_character_video_owner_path` | `20261024161000_enforce_character_video_owner_path.sql` | NAME MATCH / VERSION DRIFT |
| 20261024075220 | `move_adult_check_to_private_schema` | `20261024162000_move_adult_check_to_private_schema.sql` | NAME MATCH / VERSION DRIFT |
| 20261024083626 | `enforce_nsfw_age_gate_for_character_reads` | `20261024170000_enforce_nsfw_age_gate_for_character_reads.sql` | NAME MATCH / VERSION DRIFT |
| 20261028034854 | `encounter_mode_core_schema` | `20261028120000_encounter_mode_core_schema.sql` | NAME MATCH / VERSION DRIFT |
| 20261028055543 | `atomic_encounter_schedule_sync` | `20261028143000_atomic_encounter_schedule_sync.sql` | NAME MATCH / VERSION DRIFT |
| 20261028072202 | `trusted_encounter_interaction` | `20261028160000_trusted_encounter_interaction.sql` | NAME MATCH / VERSION DRIFT |
| 20261028072315 | `safe_encounter_schedule_resolver` | `20261028163000_safe_encounter_schedule_resolver.sql` | NAME MATCH / VERSION DRIFT |
| 20261028075129 | `trusted_chat_mode_marker` | `20261028170000_trusted_chat_mode_marker.sql` | NAME MATCH / VERSION DRIFT |
| 20261028080237 | `enforce_trusted_chat_mode` | `20261028173000_enforce_trusted_chat_mode.sql` | NAME MATCH / VERSION DRIFT |
| 20261028080945 | `encounter_session_access_check` | `20261028180000_encounter_session_access_check.sql` | NAME MATCH / VERSION DRIFT |
| 20261028103534 | `idempotent_encounter_turn_interaction` | `20261028190000_idempotent_encounter_turn_interaction.sql` | NAME MATCH / VERSION DRIFT |
| 20261028120032 | `prevent_duplicate_chat_message_charges` | `20261028193000_prevent_duplicate_chat_message_charges.sql` | NAME MATCH / VERSION DRIFT |
| 20261029011336 | `allow_all_eligible_public_encounter_schedules` | `20261029120000_allow_all_eligible_public_encounter_schedules.sql` | NAME MATCH / VERSION DRIFT |
| 20261029034207 | `allow_all_eligible_encounter_sessions` | `20261029034207_allow_all_eligible_encounter_sessions.sql` | EXACT VERSION + NAME |
| 20261029224513 | `validate_settled_encounter_interaction` | `20261029210000_validate_settled_encounter_interaction.sql` | NAME MATCH / VERSION DRIFT |
| 20261030213037 | `affinity_system_foundation` | `20261030120000_affinity_system_foundation.sql` | NAME MATCH / VERSION DRIFT |
| 20261030215321 | `encounter_turn_evidence_writer` | `20261031120000_encounter_turn_evidence_writer.sql` | NAME MATCH / VERSION DRIFT |
| 20261030222510 | `encounter_scene_settlement` | `20261031150000_encounter_scene_settlement.sql` | NAME MATCH / VERSION DRIFT |
| 20261030222553 | `block_expired_encounter_turns` | `20261031160000_block_expired_encounter_turns.sql` | NAME MATCH / VERSION DRIFT |
| 20261030224826 | `atomic_encounter_turn_reservation` | `20261031170000_atomic_encounter_turn_reservation.sql` | NAME MATCH / VERSION DRIFT |
| 20261030224911 | `allow_preexpiry_reserved_turn_completion` | `20261031180000_allow_preexpiry_reserved_turn_completion.sql` | NAME MATCH / VERSION DRIFT |
| 20261030230919 | `encounter_session_pause_resume` | `20261031190000_encounter_session_pause_resume.sql` | NAME MATCH / VERSION DRIFT |
| 20261031010419 | `allow_preexpiry_encounter_retry` | `20261031200000_allow_preexpiry_encounter_retry.sql` | NAME MATCH / VERSION DRIFT |
| 20261031010515 | `fix_encounter_retry_charge_lookup` | `20261031210000_fix_encounter_retry_charge_lookup.sql` | NAME MATCH / VERSION DRIFT |
| 20261031010719 | `restrict_encounter_retry_lifecycle_states` | `20261031220000_restrict_encounter_retry_lifecycle_states.sql` | NAME MATCH / VERSION DRIFT |
| 20261031011247 | `validate_story_batch_turn_sources` | `20261031230000_validate_story_batch_turn_sources.sql` | NAME MATCH / VERSION DRIFT |
| 20261031011426 | `encounter_evaluation_dispatch_queue` | `20261031240000_encounter_evaluation_dispatch_queue.sql` | NAME MATCH / VERSION DRIFT |
| 20261031011509 | `bound_encounter_evaluation_retries` | `20261031250000_bound_encounter_evaluation_retries.sql` | NAME MATCH / VERSION DRIFT |
| 20261031011944 | `latest_settled_encounter_for_story` | `20261031260000_latest_settled_encounter_for_story.sql` | NAME MATCH / VERSION DRIFT |
| 20261031012300 | `story_relationship_state_read_rpc` | `20261031270000_story_relationship_state_read_rpc.sql` | NAME MATCH / VERSION DRIFT |
| 20261031021650 | `city_character_affinity_display` | `20261031280000_city_character_affinity_display.sql` | NAME MATCH / VERSION DRIFT |
| 20261031033312 | `character_illustration_storage` | `20261031100000_character_illustration_storage.sql` | NAME MATCH / VERSION DRIFT |
| 20261031033429 | `fix_character_illustration_storage_policy_paths` | `20261031103000_fix_character_illustration_storage_policy_paths.sql` | NAME MATCH / VERSION DRIFT |
| 20261031055744 | `character_illustration_display_names` | `20261031120000_character_illustration_display_names.sql` | NAME MATCH / VERSION DRIFT |
| 20261031110122 | `author_encounter_schedule_descriptions` | `20261031120000_author_encounter_schedule_descriptions.sql` | NAME MATCH / VERSION DRIFT |
| 20261031110247 | `index_author_encounter_schedule_descriptions` | `20261031120500_index_author_encounter_schedule_descriptions.sql` | NAME MATCH / VERSION DRIFT |
| 20261031131524 | `character_illustration_cleanup_queue` | `20261031211200_character_illustration_cleanup_queue.sql` | NAME MATCH / VERSION DRIFT |
| 20261031131654 | `fix_character_illustration_cleanup_path_check` | `20261031212000_fix_character_illustration_cleanup_path_check.sql` | NAME MATCH / VERSION DRIFT |
| 20261101052444 | `chat_deletion_queue_foundation` | `20261101052444_chat_deletion_queue_foundation.sql` | EXACT VERSION + NAME |
| 20261101052951 | `chat_soft_delete_lifecycle` | `20261101052951_chat_soft_delete_lifecycle.sql` | EXACT VERSION + NAME |
| 20261101053732 | `chat_writer_parent_first_guards` | `20261101053732_chat_writer_parent_first_guards.sql` | EXACT VERSION + NAME |
| 20261101054027 | `encounter_chat_deletion_gates` | `20261101054027_encounter_chat_deletion_gates.sql` | EXACT VERSION + NAME |
| 20261101054353 | `chat_memory_storage_lifecycle_policies` | `20261101054353_chat_memory_storage_lifecycle_policies.sql` | EXACT VERSION + NAME |
| 20261101054423 | `fix_chat_memory_storage_insert_path` | `20261101054423_fix_chat_memory_storage_insert_path.sql` | EXACT VERSION + NAME |
| 20261101055617 | `chat_deletion_purge_worker_rpc` | `20261101055617_chat_deletion_purge_worker_rpc.sql` | EXACT VERSION + NAME |
| 20261101055901 | `fix_group_turn_content_purge_marker` | `20261101055901_fix_group_turn_content_purge_marker.sql` | EXACT VERSION + NAME |
| 20261101060225 | `preserve_wallet_character_label_after_chat_purge` | `20261101060225_preserve_wallet_character_label_after_chat_purge.sql` | EXACT VERSION + NAME |
| 20261101101343 | `enable_pg_net_for_chat_deletion_worker` | `20261101101343_enable_pg_net_for_chat_deletion_worker.sql` | EXACT VERSION + NAME |
| 20261101110211 | `account_deletion_character_video_storage_gates` | `20261101110211_account_deletion_character_video_storage_gates.sql` | EXACT VERSION + NAME |
| 20261103195621 | `20261103040547_poyozz_chat_deletion_privilege_hardening` | `20261103195621_poyozz_chat_deletion_privilege_hardening.sql` | EXACT VERSION + NAME |
| 20261104062017 | `move_character_personality_profile_to_private_info` | `20261104062017_move_character_personality_profile_to_private_info.sql` | EXACT VERSION + NAME |
| 20261104073621 | `add_ai_gateway_response_diagnostics` | `20261104073621_add_ai_gateway_response_diagnostics.sql` | EXACT VERSION + NAME |
| 20261105024814 | `restrict_legacy_personality_profile_select` | `20261104095000_restrict_legacy_personality_profile_select.sql` | NAME MATCH / VERSION DRIFT |
| 20261105223613 | `ai_model_usage_and_memory_summaries` | `20261105223613_ai_model_usage_and_memory_summaries.sql` | EXACT VERSION + NAME |
| 20261105223744 | `ai_model_usage_retry_attempt_index` | `20261105223744_ai_model_usage_retry_attempt_index.sql` | EXACT VERSION + NAME |
| 20261106092256 | `story_turn_affinity_and_phone_events` | `20261106090000_story_turn_affinity_and_phone_events.sql` | NAME MATCH / VERSION DRIFT |
| 20261106104251 | `harden_story_turn_service_role_claims` | `20261106110000_harden_story_turn_service_role_claims.sql` | NAME MATCH / VERSION DRIFT |
| 20261106112201 | `fix_story_turn_evaluation_reserved_charge` | `20261106120000_fix_story_turn_evaluation_reserved_charge.sql` | NAME MATCH / VERSION DRIFT |
| 20261106150312 | `restore_character_illustration_cleanup_rpc` | `20261106150312_restore_character_illustration_cleanup_rpc.sql` | EXACT VERSION + NAME |
| 20261107020946 | `chat_deletion_retention_14_days` | `20261107020946_chat_deletion_retention_14_days.sql` | EXACT VERSION + NAME |
| 20261109214825 | `expand_story_phone_events_to_eight_fields` | — | NO NAME MATCH |
| 20261110133607 | `story_phone_state_and_memory_summary_read` | `20261110120000_story_phone_state_and_memory_summary_read.sql` | NAME MATCH / VERSION DRIFT |
| 20261110133736 | `character_ai_profile_organization_queue` | `20261107120000_character_ai_profile_organization_queue.sql` | NAME MATCH / VERSION DRIFT |
| 20261110133743 | `schedule_character_profile_organization_worker` | `20261107123000_schedule_character_profile_organization_worker.sql` | NAME MATCH / VERSION DRIFT |
| 20261110145632 | `story_world_state_contextual_time_location` | `20261110235500_story_world_state_contextual_time_location.sql` | NAME MATCH / VERSION DRIFT |
| 20261110151753 | `story_suggested_replies_persistence` | `20261111100000_story_suggested_replies_persistence.sql` | NAME MATCH / VERSION DRIFT |
| 20261110205546 | `story_memory_summary_important_toggle` | `20261110205546_story_memory_summary_important_toggle.sql` | EXACT VERSION + NAME |
| 20261110212137 | `story_memory_summary_edit` | `20261111143000_story_memory_summary_edit.sql` | NAME MATCH / VERSION DRIFT |
| 20261110212336 | `story_memory_summary_blank_state` | `20261111144500_story_memory_summary_blank_state.sql` | NAME MATCH / VERSION DRIFT |
| 20261115235520 | `group_ai_single_orchestrator` | `20261114180000_group_ai_single_orchestrator.sql` | NAME MATCH / VERSION DRIFT |
| 20261115235527 | `batch_group_list_previews` | `20261114230000_batch_group_list_previews.sql` | NAME MATCH / VERSION DRIFT |
| 20261115235535 | `group_memory_summaries` | `20261116120000_group_memory_summaries.sql` | NAME MATCH / VERSION DRIFT |
| 20261115235539 | `mark_chat_session_read_and_story_chat_paging` | `20261116130000_mark_chat_session_read_and_story_chat_paging.sql` | NAME MATCH / VERSION DRIFT |
| 20261116012548 | `group_turn_suggested_replies` | `20261116150000_group_turn_suggested_replies.sql` | NAME MATCH / VERSION DRIFT |
| 20261116064526 | `group_story_world_state_and_opening_limit` | `20261116064526_group_story_world_state_and_opening_limit.sql` | EXACT VERSION + NAME |
| 20261117095320 | `encounter_schedule_pipeline` | `20261117095320_encounter_schedule_pipeline.sql` | EXACT VERSION + NAME |
| 20261117095344 | `encounter_evaluation_evidence_gates` | `20261117095344_encounter_evaluation_evidence_gates.sql` | EXACT VERSION + NAME |
| 20261117095358 | `encounter_relationship_greeting_pools` | `20261117095358_encounter_relationship_greeting_pools.sql` | EXACT VERSION + NAME |
| 20261117095408 | `encounter_session_manual_end` | `20261117095408_encounter_session_manual_end.sql` | EXACT VERSION + NAME |
| 20261117095414 | `schedule_encounter_evaluation_worker` | `20261117095414_schedule_encounter_evaluation_worker.sql` | EXACT VERSION + NAME |
| 20261117095918 | `encounter_schedule_weather_decisions_rls` | `20261117095918_encounter_schedule_weather_decisions_rls.sql` | EXACT VERSION + NAME |
| 20261117133518 | `encounter_dynamic_scene_catalog` | `20261117133518_encounter_dynamic_scene_catalog.sql` | EXACT VERSION + NAME |
| 20261117133525 | `encounter_schedule_batch_semantics` | `20261117133525_encounter_schedule_batch_semantics.sql` | EXACT VERSION + NAME |
| 20261117150503 | `encounter_public_character_schedule_eligibility` | `20261117150503_encounter_public_character_schedule_eligibility.sql` | EXACT VERSION + NAME |
| 20261118001029 | `preserve_reconciled_schedule_jobs` | `20261118001029_preserve_reconciled_schedule_jobs.sql` | EXACT VERSION + NAME |
| 20261118001215 | `prevent_automatic_requeue_reconciled_jobs` | `20261118001215_prevent_automatic_requeue_reconciled_jobs.sql` | EXACT VERSION + NAME |
| 20261118003128 | `preserve_manual_cancelled_schedule_jobs` | `20261118003128_preserve_manual_cancelled_schedule_jobs.sql` | EXACT VERSION + NAME |
| 20261118074655 | `encounter_schedules_allow_unavailable_windows` | `20261118074655_encounter_schedules_allow_unavailable_windows.sql` | EXACT VERSION + NAME |
| 20261118074708 | `resolve_only_published_encounter_scenes` | `20261118074708_resolve_only_published_encounter_scenes.sql` | EXACT VERSION + NAME |
| 20261118074713 | `encounter_schedule_scene_descriptions` | `20261118074713_encounter_schedule_scene_descriptions.sql` | EXACT VERSION + NAME |
| 20261118074718 | `encounter_hourly_schedule_options` | `20261118074718_encounter_hourly_schedule_options.sql` | EXACT VERSION + NAME |
| 20261118074723 | `prioritize_pending_encounter_schedule_jobs` | `20261118074723_prioritize_pending_encounter_schedule_jobs.sql` | EXACT VERSION + NAME |
| 20261118074727 | `encounter_schedule_raw_output_repair` | `20261118074727_encounter_schedule_raw_output_repair.sql` | EXACT VERSION + NAME |
| 20261118083404 | `20261118170000_character_profile_worker_timeout_observability` | — | NO NAME MATCH |
| 20261118141805 | `encounter_schedule_home_aliases_and_sleep_guard` | `20261118141805_encounter_schedule_home_aliases_and_sleep_guard.sql` | EXACT VERSION + NAME |
| 20261118170746 | `20261119000100_encounter_schedule_compact_output` | `20261119000100_encounter_schedule_compact_output.sql` | NAME MATCH / VERSION DRIFT |
| 20261118233636 | `encounter_schedule_modern_setting_inference` | `20261119000200_encounter_schedule_modern_setting_inference.sql` | NAME MATCH / VERSION DRIFT |
| 20261118233639 | `encounter_schedule_worldview_manual_review` | `20261119000300_encounter_schedule_worldview_manual_review.sql` | NAME MATCH / VERSION DRIFT |
| 20261118233712 | `encounter_schedule_worldview_review_decisions` | `20261119000500_encounter_schedule_worldview_review_decisions.sql` | NAME MATCH / VERSION DRIFT |
| 20261119000858 | `encounter_schedule_output_soft_hide` | `20261119000600_encounter_schedule_output_soft_hide.sql` | NAME MATCH / VERSION DRIFT |
| 20261119010534 | `encounter_schedule_strict_hourly_options` | `20261119000900_encounter_schedule_strict_hourly_options.sql` | NAME MATCH / VERSION DRIFT |
| 20261119030141 | `fix_encounter_schedule_publisher_jsonb_key_count` | `20261119001000_fix_encounter_schedule_publisher_jsonb_key_count.sql` | NAME MATCH / VERSION DRIFT |
| 20261119071407 | `fix_encounter_schedule_null_weather_greeting` | `20261119001200_fix_encounter_schedule_null_weather_greeting.sql` | NAME MATCH / VERSION DRIFT |
| 20261119105548 | `ai_model_usage_failed_encounter_turns` | `20261119001300_ai_model_usage_failed_encounter_turns.sql` | NAME MATCH / VERSION DRIFT |
| 20261119145525 | `character_profile_life_context_version` | `20261119160000_character_profile_life_context_version.sql` | NAME MATCH / VERSION DRIFT |
| 20261119210612 | `encounter_schedule_descriptive_location_labels` | `20261120170000_encounter_schedule_descriptive_location_labels.sql` | NAME MATCH / VERSION DRIFT |
| 20261120042233 | `20261120010100_claim_encounter_evaluation_job_by_session` | `20261120010100_claim_encounter_evaluation_job_by_session.sql` | NAME MATCH / VERSION DRIFT |
| 20261120042249 | `20261120020000_encounter_per_turn_affinity` | `20261120020000_encounter_per_turn_affinity.sql` | NAME MATCH / VERSION DRIFT |
| 20261120042313 | `20261120170000_encounter_schedule_descriptive_location_labels` | `20261120170000_encounter_schedule_descriptive_location_labels.sql` | NAME MATCH / VERSION DRIFT |
| 20261121040852 | `character_age_as_text_trigger_safe` | — | NO NAME MATCH |
| 20261121072755 | `encounter_character_affinity_live_read` | `20261120150000_encounter_character_affinity_live_read.sql` | NAME MATCH / VERSION DRIFT |
| 20261121165143 | `ai_generation_diagnostics_14_day_retention` | `20261121120000_ai_generation_diagnostics_14_day_retention.sql` | NAME MATCH / VERSION DRIFT |
| 20261121180102 | `atomic_encounter_end_metadata` | `20261122100000_atomic_encounter_end_metadata.sql` | NAME MATCH / VERSION DRIFT |
| 20261122110635 | `manual_character_profile_before_encounter_schedule` | `20261122120000_manual_character_profile_before_encounter_schedule.sql` | NAME MATCH / VERSION DRIFT |
| 20261122110638 | `scope_manual_encounter_schedule_claims` | `20261122130000_scope_manual_encounter_schedule_claims.sql` | NAME MATCH / VERSION DRIFT |
| 20261123011910 | `fixed_encounter_city_scene_anchors` | `20261123100000_fixed_encounter_city_scene_anchors.sql` | NAME MATCH / VERSION DRIFT |
| 20261123012051 | `manual_weighted_encounter_schedule_options` | `20261123110000_manual_weighted_encounter_schedule_options.sql` | NAME MATCH / VERSION DRIFT |
| 20261123012403 | `allow_manual_weighted_encounter_options` | `20261123120000_allow_manual_weighted_encounter_options.sql` | NAME MATCH / VERSION DRIFT |
| 20261123043303 | `encounter_schedule_modern_context_signals` | `20261123115500_encounter_schedule_modern_context_signals.sql` | NAME MATCH / VERSION DRIFT |
| 20261123055413 | `encounter_schedule_rain_validation_relaxed` | `20261123130000_encounter_schedule_rain_validation_relaxed.sql` | NAME MATCH / VERSION DRIFT |
| 20261123065217 | `encounter_empty_session_no_relationship` | `20261123140000_encounter_empty_session_no_relationship.sql` | NAME MATCH / VERSION DRIFT |
| 20261123071927 | `fix_encounter_empty_settlement_result` | `20261123150000_fix_encounter_empty_settlement_result.sql` | NAME MATCH / VERSION DRIFT |
| 20261123115519 | `encounter_weekly_weather_hourly` | `20261123170000_encounter_weekly_weather_hourly.sql` | NAME MATCH / VERSION DRIFT |
| 20261123121855 | `verify_encounter_weather_cron_key` | `20261123193000_verify_encounter_weather_cron_key.sql` | NAME MATCH / VERSION DRIFT |
| 20261124025456 | `encounter_schedule_repair_drafts` | `20261124090000_encounter_schedule_repair_drafts.sql` | NAME MATCH / VERSION DRIFT |
| 20261124061439 | `encounter_schedule_activity_min_length_8` | `20261124094500_encounter_schedule_activity_min_length_8.sql` | NAME MATCH / VERSION DRIFT |
| 20261124073345 | `allow_reconciliation_schedule_repair` | `20261124130000_allow_reconciliation_schedule_repair.sql` | NAME MATCH / VERSION DRIFT |
| 20261124083844 | `character_worldview_tags_and_construction_scene` | `20261124160000_character_worldview_tags_and_construction_scene.sql` | NAME MATCH / VERSION DRIFT |
| 20261124092533 | `20261124170000_preserve_jiang_chengyuan_existing_schedule_without_ai` | `20261124170000_preserve_jiang_chengyuan_existing_schedule_without_ai.sql` | NAME MATCH / VERSION DRIFT |
| 20261124093950 | `20261124180000_map_jiang_chengyuan_existing_venues_without_ai` | `20261124180000_map_jiang_chengyuan_existing_venues_without_ai.sql` | NAME MATCH / VERSION DRIFT |
| 20261124113214 | `grant_characters_select_to_api_roles` | `20261124190000_grant_characters_select_to_api_roles.sql` | NAME MATCH / VERSION DRIFT |
| 20261125133740 | `encounter_schedule_location_description_limit_20` | — | NO NAME MATCH |
| 20261125233542 | `encounter_schedule_partial_publish_remove_legacy` | `20261126063300_encounter_schedule_partial_publish_remove_legacy.sql` | NAME MATCH / VERSION DRIFT |
| 20261126034250 | `character_profile_runtime_identity_context` | `20261126100000_character_profile_runtime_identity_context.sql` | NAME MATCH / VERSION DRIFT |
| 20261126082859 | `explore_character_leaderboards` | `20261126072000_explore_character_leaderboards.sql` | NAME MATCH / VERSION DRIFT |
| 20261126105036 | `20261126190000_remove_legacy_test_diamond_grant` | `20261126190000_remove_legacy_test_diamond_grant.sql` | NAME MATCH / VERSION DRIFT |
| 20261126105040 | `20261126200000_test_diamond_package_purchases` | `20261126200000_test_diamond_package_purchases.sql` | NAME MATCH / VERSION DRIFT |
| 20261126124447 | `grant_membership_profile_columns_to_authenticated` | `20261126124447_grant_membership_profile_columns_to_authenticated.sql` | EXACT VERSION + NAME |
| 20261126124732 | `secure_private_membership_read_for_wallet_sync` | `20261126124732_secure_private_membership_read_for_wallet_sync.sql` | EXACT VERSION + NAME |
| 20261126143200 | `preserve_existing_encounter_schedules` | `20261126130000_preserve_existing_encounter_schedules.sql` | NAME MATCH / VERSION DRIFT |
| 20261126143617 | `enqueue_author_schedule_source_edits` | `20261126133000_enqueue_author_schedule_source_edits.sql` | NAME MATCH / VERSION DRIFT |
| 20261126155941 | `route_late_music_performances_to_bar` | `20261126235700_route_late_music_performances_to_bar.sql` | NAME MATCH / VERSION DRIFT |
| 20261126160214 | `enforce_music_performance_venue_by_time` | `20261126235800_enforce_music_performance_venue_by_time.sql` | NAME MATCH / VERSION DRIFT |
| 20261127000035 | `track_private_topup_totals` | `20261127010000_track_private_topup_totals.sql` | NAME MATCH / VERSION DRIFT |
| 20261127081141 | `atomic_author_schedule_editor_save` | `20261127140000_atomic_author_schedule_editor_save.sql` | NAME MATCH / VERSION DRIFT |
| 20261127081328 | `normalize_nullable_greeting_in_schedule_editor_save` | `20261127143000_normalize_nullable_greeting_in_schedule_editor_save.sql` | NAME MATCH / VERSION DRIFT |
| 20261202131426 | `relationship_stage_and_status_memory` | `20261202130000_relationship_stage_and_status_memory.sql` | NAME MATCH / VERSION DRIFT |
| 20261202140007 | `initial_relationship_context_resolution` | `20261202150000_initial_relationship_context_resolution.sql` | NAME MATCH / VERSION DRIFT |
| 20261202183703 | `memory_summary_length_is_advisory` | `20261203100000_memory_summary_length_is_advisory.sql` | NAME MATCH / VERSION DRIFT |
| 20261202183710 | `story_memory_capacity_queue` | `20261203120000_story_memory_capacity_queue.sql` | NAME MATCH / VERSION DRIFT |
| 20261203023940 | `20261201180000_memory_album_r2_and_90_day_retention` | `20261201180000_memory_album_r2_and_90_day_retention.sql` | NAME MATCH / VERSION DRIFT |
| 20261203023944 | `20261202100000_memory_photo_generation_billing` | `20261202100000_memory_photo_generation_billing.sql` | NAME MATCH / VERSION DRIFT |
| 20261203023948 | `20261202120000_memory_photo_async_jobs` | `20261202120000_memory_photo_async_jobs.sql` | NAME MATCH / VERSION DRIFT |
| 20261206112125 | `roleplay_generation_retry_circuit` | `20261206112125_roleplay_generation_retry_circuit.sql` | EXACT VERSION + NAME |
| 20261206115631 | `preserve_story_phone_state_on_omitted_metadata` | `20261206115631_preserve_story_phone_state_on_omitted_metadata.sql` | EXACT VERSION + NAME |
| 20261207100930 | `story_phone_stable_field_identity` | `20261207090000_story_phone_stable_field_identity.sql` | NAME MATCH / VERSION DRIFT |
| 20261207100934 | `group_turn_atomic_suggestions` | `20261207110000_group_turn_atomic_suggestions.sql` | NAME MATCH / VERSION DRIFT |
| 20261208022432 | `memory_photo_album_notice_sync` | `20261208100000_memory_photo_album_notice_sync.sql` | NAME MATCH / VERSION DRIFT |
| 20261208043224 | `memory_photo_download_proxy_and_ledger_labels` | `20261208130000_memory_photo_download_proxy_and_ledger_labels.sql` | NAME MATCH / VERSION DRIFT |
| 20261208071635 | `unified_chat_read_states` | `20261208140000_unified_chat_read_states.sql` | NAME MATCH / VERSION DRIFT |
| 20261208083536 | `image_generation_vouchers` | `20261208083536_image_generation_vouchers.sql` | EXACT VERSION + NAME |
| 20261208114737 | `repair_chat_read_watermark_clock_skew` | `20261208183000_repair_chat_read_watermark_clock_skew.sql` | NAME MATCH / VERSION DRIFT |
| 20261209095345 | `read_watermark_uses_persisted_assistant_messages` | `20261209120000_read_watermark_uses_persisted_assistant_messages.sql` | NAME MATCH / VERSION DRIFT |
| 20261210034011 | `harden_test_diamond_purchase_request_payload` | `20261210100000_harden_test_diamond_purchase_request_payload.sql` | NAME MATCH / VERSION DRIFT |
| 20261210055827 | `restrict_encounter_schedule_trigger_rpc` | `20261210045000_restrict_encounter_schedule_trigger_rpc.sql` | NAME MATCH / VERSION DRIFT |
| 20261210063415 | `restrict_legacy_public_character_turn_count_rpc` | `20261210070000_restrict_legacy_public_character_turn_count_rpc.sql` | NAME MATCH / VERSION DRIFT |
| 20261210080039 | `make_public_encounter_schedule_reads_readonly` | `20261210080000_make_public_encounter_schedule_reads_readonly.sql` | NAME MATCH / VERSION DRIFT |
| 20261211002618 | `restore_character_column_least_privilege` | `20261211090000_restore_character_column_least_privilege.sql` | NAME MATCH / VERSION DRIFT |
| 20261211022725 | `grant_character_worldview_tags_to_authenticated` | `20261211100000_grant_character_worldview_tags_to_authenticated.sql` | NAME MATCH / VERSION DRIFT |
| 20261211024254 | `memory_summary_owner_guard` | `20261211030000_memory_summary_owner_guard.sql` | NAME MATCH / VERSION DRIFT |
| 20261211040034 | `revoke_anon_default_table_grants` | `20261211050000_revoke_anon_default_table_grants.sql` | NAME MATCH / VERSION DRIFT |
| 20261211045257 | `exclude_archived_story_sessions_from_reuse` | `20261211130000_exclude_archived_story_sessions_from_reuse.sql` | NAME MATCH / VERSION DRIFT |
| 20261211054455 | `enforce_nsfw_age_gate_for_group_creation` | `20261211053000_enforce_nsfw_age_gate_for_group_creation.sql` | NAME MATCH / VERSION DRIFT |
| 20261211055508 | `enforce_nsfw_age_gate_for_story_start` | `20261211060000_enforce_nsfw_age_gate_for_story_start.sql` | NAME MATCH / VERSION DRIFT |
| 20261212002043 | `account_deletion_character_storage_write_freeze` | `20261212002043_account_deletion_character_storage_write_freeze.sql` | EXACT VERSION + NAME |
| 20261212002117 | `account_is_active_auth_user_existence_guard` | `20261212002117_account_is_active_auth_user_existence_guard.sql` | EXACT VERSION + NAME |
| 20261212002857 | `account_deletion_character_child_write_freeze_and_rpc_guards` | `20261212002857_account_deletion_character_child_write_freeze_and_rpc_guards.sql` | EXACT VERSION + NAME |
| 20261212004311 | `fix_replace_character_schedules_from_editor_delete_order` | `20261212004311_fix_replace_character_schedules_from_editor_delete_order.sql` | EXACT VERSION + NAME |
| 20261212010059 | `guard_background_workers_for_pending_account_deletion` | — | NO NAME MATCH |
| 20261212062509 | `fix_whisper_author_identity_redaction` | `20261212140000_fix_whisper_author_identity_redaction.sql` | NAME MATCH / VERSION DRIFT |
| 20261212114812 | `account_deletion_worker_durable_lease` | `20261212190000_account_deletion_worker_durable_lease.sql` | NAME MATCH / VERSION DRIFT |
| 20261212121628 | `account_deletion_preservation_and_chat_retention` | `20261212195000_account_deletion_preservation_and_chat_retention.sql` | NAME MATCH / VERSION DRIFT |
| 20261212140657 | `account_deletion_memory_photo_generation_lock` | `20261212203000_account_deletion_memory_photo_generation_lock.sql` | NAME MATCH / VERSION DRIFT |
| 20261212140705 | `account_deletion_reference_cleanup_queue` | `20261212210000_account_deletion_reference_cleanup_queue.sql` | NAME MATCH / VERSION DRIFT |
| 20261212172705 | `restore_public_explore_character_read_fields` | `20261212172705_restore_public_explore_character_read_fields.sql` | EXACT VERSION + NAME |
| 20261212172829 | `exclude_archived_characters_from_public_explore` | `20261212172829_exclude_archived_characters_from_public_explore.sql` | EXACT VERSION + NAME |
| 20261214015146 | `add_account_classifications` | `20261214090000_add_account_classifications.sql` | NAME MATCH / VERSION DRIFT |
| 20261214015314 | `add_heartbeat_task_event_ledger` | `20261214100000_add_heartbeat_task_event_ledger.sql` | NAME MATCH / VERSION DRIFT |
| 20261214033554 | `heartbeat_task_progress_and_rewards` | `20261214120000_heartbeat_task_progress_and_rewards.sql` | NAME MATCH / VERSION DRIFT |
| 20261214033634 | `backfill_heartbeat_task_events` | `20261214121500_backfill_heartbeat_task_events.sql` | NAME MATCH / VERSION DRIFT |
| 20261214033815 | `harden_heartbeat_private_ledgers` | `20261214123000_harden_heartbeat_private_ledgers.sql` | NAME MATCH / VERSION DRIFT |
| 20261214034002 | `harden_heartbeat_event_capture_order` | `20261214124500_harden_heartbeat_event_capture_order.sql` | NAME MATCH / VERSION DRIFT |
| 20261214034033 | `sync_heartbeat_public_comment_evidence` | `20261214130000_sync_heartbeat_public_comment_evidence.sql` | NAME MATCH / VERSION DRIFT |
| 20261214234928 | `heartbeat_daily_share_only` | `20261215100000_heartbeat_daily_share_only.sql` | NAME MATCH / VERSION DRIFT |
| 20261214234951 | `fix_heartbeat_daily_progress_denominator` | `20261215103000_fix_heartbeat_daily_progress_denominator.sql` | NAME MATCH / VERSION DRIFT |
| 20261215004327 | `heartbeat_social_platform_share` | `20261215110000_heartbeat_social_platform_share.sql` | NAME MATCH / VERSION DRIFT |
| 20261215041441 | `heartbeat_native_share_sheet` | `20261215120000_heartbeat_native_share_sheet.sql` | NAME MATCH / VERSION DRIFT |
| 20261215043355 | `reduce_daily_chat_reward_to_5` | `20261215130000_reduce_daily_chat_reward_to_5.sql` | NAME MATCH / VERSION DRIFT |
| 20261215043940 | `heartbeat_companion_and_memory_photo_task` | `20261215150000_heartbeat_companion_and_memory_photo_task.sql` | NAME MATCH / VERSION DRIFT |
| 20261215111911 | `account_deletion_reference_cleanup_lease_fencing` | `20261214234456_account_deletion_reference_cleanup_lease_fencing.sql` | NAME MATCH / VERSION DRIFT |
| 20261215111916 | `account_deletion_ai_content_retention` | `20261215003100_account_deletion_ai_content_retention.sql` | NAME MATCH / VERSION DRIFT |
| 20261216122747 | `account_deletion_user_rpc_least_privilege` | `20261215124500_account_deletion_user_rpc_least_privilege.sql` | NAME MATCH / VERSION DRIFT |
| 20261216190539 | `account_deletion_requests_service_role_read_only` | `20261216140000_account_deletion_requests_service_role_read_only.sql` | NAME MATCH / VERSION DRIFT |
| 20261217041306 | `story_phone_initial_snapshot` | `20261217090000_story_phone_initial_snapshot.sql` | NAME MATCH / VERSION DRIFT |
| 20261217041735 | `character_profile_source_payload_registry_sync` | — | NO NAME MATCH |
| 20261222045218 | `ai_character_creation_billing` | `20261219170000_ai_character_creation_billing.sql` | NAME MATCH / VERSION DRIFT |
| 20261223063231 | `20261223130000_unified_ai_generation_cost_ledger` | `20261223130000_unified_ai_generation_cost_ledger.sql` | NAME MATCH / VERSION DRIFT |
| 20261223063238 | `20261223140000_ai_generation_raw_records` | `20261223140000_ai_generation_raw_records.sql` | NAME MATCH / VERSION DRIFT |
| 20261224131717 | `roleplay_generation_rolling_30m_circuit` | `20261223180000_roleplay_generation_rolling_30m_circuit.sql` | NAME MATCH / VERSION DRIFT |
| 20261224190937 | `private_story_timeline` | `20261225183000_private_story_timeline.sql` | NAME MATCH / VERSION DRIFT |
| 20261229234250 | `20261227100000_proactive_message_job_ledger` | — | NO NAME MATCH |
| 20261229234253 | `20261227110000_claim_proactive_message_jobs` | — | NO NAME MATCH |
| 20261229234257 | `20261227120000_proactive_calendar_event_templates` | — | NO NAME MATCH |
| 20261229234300 | `20261227130000_finalize_proactive_message_job` | — | NO NAME MATCH |
| 20261229234303 | `20261227140000_resolve_proactive_birthday_from_profile` | — | NO NAME MATCH |
| 20261229234306 | `20261227150000_proactive_frequency_policy` | — | NO NAME MATCH |
| 20261229234309 | `20261227160000_seed_proactive_calendar_message_templates` | — | NO NAME MATCH |
| 20261229234312 | `20261227170000_guard_missing_taiwan_calendar_table` | — | NO NAME MATCH |
| 20261229234316 | `20261227180000_proactive_calendar_candidate_scan` | — | NO NAME MATCH |
| 20261229234319 | `20261227190000_seed_relationship_checkin_templates` | — | NO NAME MATCH |
| 20261229234326 | `20261227200000_schedule_proactive_message_worker` | — | NO NAME MATCH |
| 20261229234330 | `20261227210000_cancel_proactive_jobs_on_archive` | — | NO NAME MATCH |
| 20261229234332 | `20261227220000_proactive_personality_trait_normalizer` | — | NO NAME MATCH |
| 20261230000248 | `20261230100000_proactive_message_send_flag_from_vault` | — | NO NAME MATCH |
| 20261231122802 | `admin_rbac_foundation` | — | NO NAME MATCH |
| 20261231122857 | `admin_audit_preserve_actor_id` | — | NO NAME MATCH |
| 20261231123207 | `admin_authenticated_context_rpc` | — | NO NAME MATCH |
| 20261231123235 | `admin_context_audit_function_volatility` | — | NO NAME MATCH |
| 20261231123244 | `admin_permission_key_allowlist_guard` | — | NO NAME MATCH |
| 20261231185330 | `admin_automation_center_foundation` | — | NO NAME MATCH |
| 20261231193346 | `admin_chat_read_permission` | — | NO NAME MATCH |
| 20270101020125 | `admin_player_login_events` | — | NO NAME MATCH |
| 20270101020750 | `admin_image_studio` | — | NO NAME MATCH |
| 20270101021212 | `admin_image_studio_template_versions` | — | NO NAME MATCH |
| 20270101023851 | `admin_image_studio_private_rpc` | — | NO NAME MATCH |
| 20270101024522 | `admin_site_content_manager` | — | NO NAME MATCH |
| 20270101025354 | `admin_site_content_user_reads` | — | NO NAME MATCH |
| 20270101032407 | `site_content_service_rpcs` | — | NO NAME MATCH |
| 20270101045916 | `site_content_banner_read_tracking` | — | NO NAME MATCH |
| 20270101045921 | `site_content_public_banner_visibility` | — | NO NAME MATCH |
| 20270102042254 | `restrict_legacy_public_character_turn_count_rpc` | `20261210070000_restrict_legacy_public_character_turn_count_rpc.sql` | NAME MATCH / VERSION DRIFT |
| 20270102043237 | `align_public_character_eligibility_in_security_definer_rpcs` | — | NO NAME MATCH |
| 20270102043535 | `bound_public_character_turn_count_batches` | — | NO NAME MATCH |
| 20270102052539 | `restrict_legacy_encounter_weather_rpc` | — | NO NAME MATCH |

## Repository-only migration files

| File version | Repository file |
|---|---|
| `20261015151500` | `20261015151500_optimize_rls_auth_initplan_policies.sql` |
| `20261015` | `20261015_character_soft_delete.sql` |
| `20261016003000` | `20261016003000_guard_chat_turn_assistant_upsert.sql` |
| `20261017013000` | `20261017013000_validate_group_name_length_constraint.sql` |
| `20261019100000` | `20261019100000_add_chat_group_pinned.sql` |
| `20261020120000` | `20261020120000_restrict_test_diamond_grant_rpc.sql` |
| `20261020150000` | `20261020150000_soft_delete_memory_photo_rpc.sql` |
| `20261021090000` | `20261021090000_public_character_turn_count.sql` |
| `20261024170000` | `20261024170000_fix_owner_nsfw_character_read.sql` |
| `20261024180000` | `20261024180000_fix_nsfw_public_rpc_age_gate.sql` |
| `20261104130000` | `20261104130000_reconcile_stale_story_chat_turns.sql` |
| `20261104140000` | `20261104140000_restrict_chat_turn_rpc_execution.sql` |
| `20261106140000` | `20261106140000_expand_story_phone_events_to_five_fields.sql` |
| `20261111130000` | `20261111130000_activate_chat_message_write_guards.sql` |
| `20261113040000` | `20261113040000_retain_cron_job_history_seven_days.sql` |
| `20261113050000` | `20261113050000_allow_existing_chat_character_media_read.sql` |
| `20261113060000` | `20261113060000_allow_chat_snapshot_image_storage_reads.sql` |
| `20261114130000` | `20261114130000_add_bounded_character_comment_reads.sql` |
| `20261114200000` | `20261114200000_batch_character_story_and_encounter_schedule_reads.sql` |
| `20261115090000` | `20261115090000_batch_followed_author_latest_characters.sql` |
| `20261116170000` | `20261116170000_preserve_group_character_avatar_snapshots.sql` |
| `20261116171000` | `20261116171000_allow_existing_chat_portrait_access.sql` |
| `20261116172000` | `20261116172000_backfill_existing_chat_snapshot_image_paths.sql` |
| `20261120030000` | `20261120030000_seed_encounter_relationship_state.sql` |
| `20261120040000` | `20261120040000_mark_encounter_ended_when_schedule_closes.sql` |
| `20261120151000` | `20261120151000_atomic_encounter_pause_resume_metadata.sql` |
| `20261120152000` | `20261120152000_opt_in_encounter_evaluation_worker_scheduler.sql` |
| `20261121100000` | `20261121100000_character_age_as_text.sql` |
| `20261122140000` | `20261122140000_encounter_schedule_natural_locations_and_rain_fallbacks.sql` |
| `20261215153000` | `20261215153000_update_daily_companion_task_description.sql` |

## Duplicate repository version prefixes

- `20261015151500` (2 files): `20261015151500_freeze_group_access_pending_deletion.sql`, `20261015151500_optimize_rls_auth_initplan_policies.sql`
- `20261015` (5 files): `20261015_character_soft_delete.sql`, `20261015_chat_session_character_access.sql`, `20261015_chat_turn_ledger_idempotency.sql`, `20261015_chat_turn_transaction_functions.sql`, `20261015_fix_reserve_chat_turn_conflict_target.sql`
- `20261020120000` (2 files): `20261020120000_restrict_test_diamond_grant_rpc.sql`, `20261020120000_unified_memory_album.sql`
- `20261023120000` (2 files): `20261023120000_exclude_deleted_group_messages_from_turn_counts.sql`, `20261023120000_protect_whisper_reply_direct_select.sql`
- `20261024170000` (2 files): `20261024170000_enforce_nsfw_age_gate_for_character_reads.sql`, `20261024170000_fix_owner_nsfw_character_read.sql`
- `20261031120000` (3 files): `20261031120000_author_encounter_schedule_descriptions.sql`, `20261031120000_character_illustration_display_names.sql`, `20261031120000_encounter_turn_evidence_writer.sql`

## Duplicate ledger names

- `isolate_character_private_info`: 20261015065943, 20261016004515
- `group_chat_billing_per_character`: 20261023012000, 20261023035710
- `encounter_schedule_descriptive_location_labels`: 20261119210612, 20261120042313
- `restrict_legacy_public_character_turn_count_rpc`: 20261210063415, 20270102042254

## Known evidence and constraints

- Four legacy 8-digit `20261015_*.sql` files have corresponding 14-digit files with the same normalized migration names. Three pairs are byte-identical; `chat_turn_ledger_idempotency` differs in comments/length and requires SQL-body equivalence confirmation before classifying as duplicate. The fifth `character_soft_delete` file has no same-name ledger mapping and must be treated as historical/pre-ledger candidate, not silently deleted.
- `20261020120000_unified_memory_album.sql` contains a comment that it was staged for review/not applied, while TEST ledger has a `unified_memory_album` record under a different version. Resolve the apparent provenance conflict against actual function/table definitions before using this file.
- `20261015190000_restore_test_account_deletion_five_minute_grace_period.sql` is explicitly TEST-only; TEST currently uses a five-minute grace period. Do not carry this value into Production.
- TEST diamond purchase migrations/RPCs are simulated purchases and must be excluded from Production or replaced with the real payment-provider integration.
- Existing `current-state-structure.json`, `current-state-routines.json`, and `current-state-security.json` were captured in 2026-11 and are marked disposable-only; they are not a current complete Production baseline.
- The fresh 2027-01-02 hosted TEST schema catalog is captured separately in `hosted-test-schema-*-2027-01-02.json`; it is a schema reference, not a historical migration chain.
- The existing local replay workflow deliberately loads a synthetic current-state baseline rather than replaying the entire migration directory, because the original pre-ledger `public.profiles` and `public.characters` CREATE TABLE source is not present in the historical migration chain.

## Safe next steps

1. For all 79 no-name-match ledger entries, search drafts, exact historical branches/commits, SQL Editor history and current-state object provenance; do not invent migration SQL from names.
2. For all 185 name-match/version-drift entries, compare SQL bodies and current DB object definitions; map each to a canonical migration version only after proof.
3. Resolve the six duplicate version-prefix groups; do not rename/delete files solely to satisfy CLI parsing.
4. Build a new Production baseline from the fresh schema catalog, after removing TEST-only purchase objects and replacing TEST-specific settings.
5. Replay the proposed baseline in a disposable Supabase environment and compare object fingerprints, RLS/ACL, Storage policies, triggers and routines.
6. Keep Production untouched until the baseline and release gates are approved.
