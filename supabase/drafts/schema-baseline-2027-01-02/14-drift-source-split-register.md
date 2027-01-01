# 14 Meaningful Migration Drift Entries — Source Split Register

Date: 2027-01-02  
TEST project: `ouyewoagbmtqehbofrje`  
Status: exact ledger bodies archived; source split decisions recorded; executable migration folder not yet rewritten.

The exact TEST ledger SQL is preserved in `historical-ledger/` and in `14-ledger-exact-statements.json`. Those files are provenance archives, not executable migrations. Do not apply them from `supabase/drafts/`.

| TEST ledger version | Existing candidate file | Difference and evidence | Required disposition |
|---|---|---|---|
| `20261015153435` | `20261015153500_harden_character_soft_delete_helper_rpc.sql` | Candidate changes the helper to SECURITY INVOKER; live TEST helper remains SECURITY DEFINER. | Preserve ledger body. Candidate security change is not reflected and needs separate security review; do not promote it as historical SQL. |
| `20261021093628` | `20261021100000_add_character_phone_settings.sql` | Candidate drops the check constraint before re-adding it; ledger only adds it. Live column/check exist. | Preserve ledger body. Treat the idempotent rewrite as a separate replay-hardening proposal, not a historical replacement. |
| `20261028075129` | `20261028170000_trusted_chat_mode_marker.sql` | Candidate uses unguarded ADD CONSTRAINT; ledger has a catalog guard. | Preserve guarded ledger body. Candidate is less replay-safe and must not replace it. |
| `20261031011426` | `20261031240000_encounter_evaluation_dispatch_queue.sql` | Candidate adds CREATE EXTENSION pg_cron; TEST has pg_cron 1.6.4 installed. | Preserve ledger body. Track pg_cron as an explicit platform prerequisite, not inside the historical queue migration. |
| `20261110133736` | `20261107120000_character_ai_profile_organization_queue.sql` | Candidate adds phone_settings to profile payload; later identity-context work adds it and live payload includes it. | Preserve original queue body; the later TEST ledger entry `20261217041735_character_profile_source_payload_registry_sync` is the recorded source for the phone_settings payload addition. |
| `20261110212137` | `20261111143000_story_memory_summary_edit.sql` | Candidate changes 10,000-character limit to 1,000; live TEST retains 10,000 and empty-string clear behavior. | Preserve ledger body. The 1,000 limit is an unapproved behavior change; keep out of historical replay pending product decision. |
| `20261124083844` | `20261124160000_character_worldview_tags_and_construction_scene.sql` | Candidate trigger replacement differs from ledger's one-time schedule-job requeue DO block. | Preserve ledger requeue body. The trigger candidate is only a repository file, not a later TEST ledger entry; no matching live TEST worldview trigger was found. Keep it as an unverified proposal until its runtime effect and ordering are reviewed. |
| `20261124092533` | `20261124170000_preserve_jiang_chengyuan_existing_schedule_without_ai.sql` | Ledger includes a targeted pending-job cancellation plus schedule correction; candidate is not the same data operation. | Preserve exact ledger operation. The separate later TEST ledger entry is `20261124093950` (recorded name `20261124180000_map_jiang_chengyuan_existing_venues_without_ai`), which maps additional venue keys. Re-check exact affected-row predicates before any execution. |
| `20261126034250` | `20261126100000_character_profile_runtime_identity_context.sql` | Candidate includes phone_settings in source payload; live payload contains it. | Preserve exact ledger body; the later TEST ledger entry `20261217041735_character_profile_source_payload_registry_sync` contains the phone_settings payload addition reflected in live TEST. |
| `20261127081141` | `20261127140000_atomic_author_schedule_editor_save.sql` | Candidate coalesces nullable greeting to empty string and adds explicit transaction wrapper; live function coalesces greeting. | Preserve exact ledger body. The later TEST ledger entry `20261127081328_normalize_nullable_greeting_in_schedule_editor_save` explicitly patches nullable greeting to empty string; keep it as a separate ordered migration. |
| `20261207100934` | `20261207110000_group_turn_atomic_suggestions.sql` | Candidate changes exactly-three validation to up-to-three and adds a four-argument overload; live TEST still requires exactly three and has only the five-argument overload. | Preserve ledger body. Treat candidate as pending API change; do not include in baseline until product/API review and tests. |
| `20261212114812` | `20261212190000_account_deletion_worker_durable_lease.sql` | Candidate rewrites claim/lease/recovery contract; live claim RPC matches compact ledger implementation. | Preserve ledger body. Keep rewrite separate and gated; worker execution remains disabled until lease semantics, callers, retries, and billing safety are verified. |
| `20261214234928` | `20261215100000_heartbeat_daily_share_only.sql` | Candidate changes daily denominator from 3 to 4; later repo migration `20261215103000_fix_heartbeat_daily_progress_denominator.sql` owns the denominator correction. | Preserve ledger body; the later TEST ledger entry is `20261214234951_fix_heartbeat_daily_progress_denominator` (not the similarly named repository timestamp `20261215103000`). Live TEST reports `daily_total=4` and the progress percentage uses the four-task denominator. |
| `20270101045916` | `20270101040000_site_content_banner_read_tracking.sql` | Candidate folds anonymous all-target banner visibility/read COALESCE behavior into the earlier file; later ledger-restored `20270101045921_site_content_public_banner_visibility.sql` contains the public visibility step. | Preserve ledger body and keep public visibility as the later TEST ledger entry `20270101045921_site_content_public_banner_visibility`. |

## Completion criteria for this register

- [x] Exact TEST ledger statements for all 14 versions preserved under `supabase/drafts/schema-baseline-2027-01-02/historical-ledger/`.
- [x] Each candidate file mapped to its ledger entry and disposition.
- [x] Search TEST ledger for later source entries and distinguish ledger-applied sources from repo-only candidates.
- [ ] Review untracked candidate behavior (security-mode change, 1,000-character limit, group suggestion relaxation, account-deletion worker rewrite, worldview trigger) as separate product/security decisions.
- [ ] Reconcile the executable `supabase/migrations/` folder without duplicate version prefixes or accidental pending behavior.
- [ ] Run local/disposable replay and verify the resulting schema fingerprint.

No migration was applied or marked applied during this work. No TEST or PRODUCTION database was changed.
