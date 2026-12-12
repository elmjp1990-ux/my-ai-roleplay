import assert from "node:assert/strict";
import fs from "node:fs";

const worker = fs.readFileSync("supabase/functions/_shared/encounter-schedule-organizer-handler.ts", "utf8");
const profileWorker = fs.readFileSync("supabase/functions/character-profile-organization-worker/index.ts", "utf8");
const pipeline = fs.readFileSync("supabase/drafts/encounter-schedule-pipeline.sql", "utf8");
const fixedSceneMigration = fs.readFileSync("supabase/migrations/20261123100000_fixed_encounter_city_scene_anchors.sql", "utf8");
const batchSemantics = fs.readFileSync("supabase/migrations/20261117133525_encounter_schedule_batch_semantics.sql", "utf8");
const html = fs.readFileSync("index.html", "utf8") + "\n" + fs.readFileSync("app.js", "utf8");
const modalRenderer = fs.readFileSync("modal-renderer.js", "utf8");
const generator = fs.readFileSync("supabase/functions/_shared/encounter-schedule-generation.ts", "utf8");
const sparseScheduleMigration = fs.readFileSync("supabase/migrations/20261118074655_encounter_schedules_allow_unavailable_windows.sql", "utf8");
const publishedSceneResolverMigration = fs.readFileSync("supabase/migrations/20261118074708_resolve_only_published_encounter_scenes.sql", "utf8");
const sceneDescriptionMigration = fs.readFileSync("supabase/migrations/20261118074713_encounter_schedule_scene_descriptions.sql", "utf8");
const hourlyScheduleMigration = fs.readFileSync("supabase/migrations/20261118074718_encounter_hourly_schedule_options.sql", "utf8");
const compactScheduleMigration = fs.readFileSync("supabase/migrations/20261119000100_encounter_schedule_compact_output.sql", "utf8");
const strictHourlyScheduleMigration = fs.readFileSync("supabase/migrations/20261119000900_encounter_schedule_strict_hourly_options.sql", "utf8");
const pendingPriorityMigration = fs.readFileSync("supabase/migrations/20261118074723_prioritize_pending_encounter_schedule_jobs.sql", "utf8");
const rawOutputRepairMigration = fs.readFileSync("supabase/migrations/20261118074727_encounter_schedule_raw_output_repair.sql", "utf8");
const rawOutputRepairReplay = fs.readFileSync("supabase/drafts/replay-encounter-schedule-output-repair.sql", "utf8");
const rawOutputSoftHideMigration = fs.readFileSync("supabase/migrations/20261119000600_encounter_schedule_output_soft_hide.sql", "utf8");
const reconciliationRepairMigration = fs.readFileSync("supabase/migrations/20261124130000_allow_reconciliation_schedule_repair.sql", "utf8");
const worldviewTagsMigration = fs.readFileSync("supabase/migrations/20261124160000_character_worldview_tags_and_construction_scene.sql", "utf8");
const cityMap = fs.readFileSync("city-map.js", "utf8");
const rawOutputSoftHideReplay = fs.readFileSync("supabase/drafts/replay-encounter-schedule-output-soft-hide.sql", "utf8");
const scheduleRepairDraftMigration = fs.readFileSync("supabase/migrations/20261124090000_encounter_schedule_repair_drafts.sql", "utf8");
const scheduleRepairDraftReplay = fs.readFileSync("supabase/drafts/replay-encounter-schedule-repair-drafts.sql", "utf8");
const providerAdapter = fs.readFileSync("supabase/functions/_shared/openrouter-chat-completions.ts", "utf8");
const replayWorkflow = fs.readFileSync(".github/workflows/supabase-local-migration-replay.yml", "utf8");
const replaySchedule = fs.readFileSync("supabase/drafts/replay-encounter-schedule-pipeline.sql", "utf8");
const replayEncounterState = fs.readFileSync("supabase/drafts/replay-encounter-relationship-greeting-pools.sql", "utf8");
const weatherWorker = fs.readFileSync("supabase/functions/encounter-weather-sync/index.ts", "utf8");

assert.match(worker, /requestOpenRouterChatCompletion/);
assert.match(worker, /POYOZZ_DEFAULT_CHAT_MODEL/);
assert.match(worker, /claim_encounter_schedule_batch/);
assert.match(worker, /publish_encounter_schedule_batch/);
assert.match(worker, /fail_encounter_schedule_batch/);
assert.match(worker, /parseEncounterScheduleBatchOutput/);
assert.match(worker, /recordRawGenerationOutput/);
assert.match(worker, /handleScheduleRepair/);
const repairDraftHandler = worker.slice(
  worker.indexOf("async function handleScheduleRepairDraft"),
  worker.indexOf("async function handleScheduleRepair(", worker.indexOf("async function handleScheduleRepairDraft"))
);
assert.ok(repairDraftHandler.length > 0, "Persistent repair draft handler must exist");
assert.match(repairDraftHandler, /status: "draft"/);
assert.match(repairDraftHandler, /ai_called: false/);
assert.doesNotMatch(repairDraftHandler, /requestProvider|claim_encounter_schedule_repair|publish_encounter_schedule_batch/,
  "Saving a repair draft must never call AI or publish schedules");
assert.match(replayWorkflow, /20261124090000_encounter_schedule_repair_drafts\.sql/);
assert.match(replayWorkflow, /replay-encounter-schedule-repair-drafts\.sql/);
assert.match(worker, /mode === "repair_list"/);
assert.match(worker, /mode === "repair_draft"/);
assert.match(worker, /handleScheduleRepairDraft/);
assert.match(worker, /status: "draft"/);
assert.match(worker, /latest_revision_text/);
assert.match(worker, /\["failed", "needs_reconciliation"\]\.includes\(job\.status\)/,
  "Repair list must keep uncertain publish jobs visible so saved drafts can be recovered");
assert.match(worker, /job_status:/,
  "Repair list must expose the job state so the UI can prevent unsafe republishing");
assert.match(scheduleRepairDraftMigration, /\x27draft\x27/);
assert.match(scheduleRepairDraftMigration, /encounter_schedule_generation_output_revisions_status_check/);
assert.match(scheduleRepairDraftReplay, /\x27draft\x27/);
assert.match(worker, /claim_encounter_schedule_repair/);
assert.match(worker, /eq\("actor_user_id", actorUserId\)/);
assert.match(worker, /originalBatch\.is_manual !== true/);
assert.match(worker, /job\.source_hash !== output\.source_hash/);
assert.match(worker, /\["failed", "needs_reconciliation"\]\.includes\(job\.status\)/);
assert.match(reconciliationRepairMigration, /needs_reconciliation/);
assert.match(reconciliationRepairMigration, /last_completed_source_hash/);
assert.match(reconciliationRepairMigration, /character_schedules/);
assert.doesNotMatch(worker, /\.delete\(\)\.lt\("expires_at"/, "Expired originals must never be hard-deleted by repair_list");
assert.match(worker, /"dismissed"/);
assert.match(worker, /"repair_hide"/);
assert.match(worker, /removed_at/);
assert.match(html, /hide-encounter-schedule-output/);
assert.doesNotMatch(html, /needsReconciliation\s*\?\s*\x27disabled/);
assert.match(html, /data-action="auto-repair-encounter-schedule-output"/);
assert.match(html, /data-action="repair-encounter-schedule-output"/);
assert.match(html, /原始 AI 回覆與所有修正版本仍會保留/);
assert.match(rawOutputSoftHideMigration, /ADD COLUMN IF NOT EXISTS removed_at timestamptz/);
assert.ok(rawOutputSoftHideMigration.includes("REVOKE DELETE ON TABLE public.encounter_schedule_generation_outputs FROM service_role"));
assert.ok(rawOutputSoftHideMigration.includes("REVOKE DELETE ON TABLE public.encounter_schedule_generation_output_revisions FROM service_role"));
assert.match(rawOutputSoftHideReplay, /encounter_schedule_output_physical_delete_still_granted/);
assert.match(worker, /repairableJobByCharacter/);
assert.match(worker, /\["failed", "needs_reconciliation"\]\.includes\(job\.status\)/);
assert.match(worker, /!\["failed", "needs_reconciliation"\]\.includes\(job\.status\)/,
  "Publishing may resume from reconciliation only after the guarded DB claim");
assert.match(worker, /updateRawGenerationOutput\(admin, rawOutputIdByCharacter\.get\(item\.sourceId\)[\s\S]*?"completed"/);

assert.match(worker, /updateRawGenerationOutput\(admin, rawOutputId/);

assert.match(worker, /original_preserved: true/);
assert.match(worker, /ai_called: false/);
assert.match(providerAdapter, /rawResponseBody/);
assert.match(providerAdapter, /rawOutputText/);
assert.match(providerAdapter, /finishReason/);
assert.match(rawOutputRepairMigration, /CREATE TABLE IF NOT EXISTS public\.encounter_schedule_generation_outputs/);
assert.match(rawOutputRepairMigration, /CREATE TABLE IF NOT EXISTS public\.encounter_schedule_generation_output_revisions/);
assert.match(rawOutputRepairMigration, /ENABLE ROW LEVEL SECURITY/);
assert.match(rawOutputRepairMigration, /REVOKE ALL ON TABLE public\.encounter_schedule_generation_outputs FROM PUBLIC, anon, authenticated/);
assert.match(rawOutputRepairMigration, /claim_encounter_schedule_repair/);
assert.match(rawOutputRepairMigration, /p_expected_source_hash/);
assert.match(rawOutputRepairMigration, /expires_at timestamptz NOT NULL DEFAULT/);
assert.match(rawOutputRepairMigration, /encounter_schedule_raw_output_immutable/);
assert.match(rawOutputRepairMigration, /encounter_schedule_output_revision_immutable/);
assert.match(rawOutputRepairMigration, /encounter_schedule_original_ai_response_is_immutable/);
assert.match(rawOutputRepairMigration, /encounter_schedule_manual_revision_is_immutable/);
assert.match(rawOutputRepairReplay, /encounter_schedule_private_ai_output_exposed_to_client_roles/);
assert.match(rawOutputRepairReplay, /encounter_schedule_repair_rpc_grants_invalid/);
assert.match(rawOutputRepairReplay, /encounter_schedule_immutable_triggers_missing/);
assert.match(rawOutputSoftHideMigration, /encounter_schedule_generation_outputs_visible_actor_idx/);
assert.match(rawOutputSoftHideReplay, /encounter_schedule_output_soft_hide_columns_missing/);


assert.doesNotMatch(worker, /get_encounter_dynamic_scene_usage|dynamic_scene_limit_or_sharing_invalid/);
assert.match(worker, /findPrivateContextLeak/);
assert.match(worker, /\.eq\("status", "pending"\)/);
assert.match(worker, /failed_jobs_preserved: true/);
assert.match(worker, /status: "no_pending_jobs"/);
assert.doesNotMatch(worker, /enqueue_encounter_schedule_generation_test_batch/,
  "Manual test clicks must not rescan or re-enqueue failed characters");
assert.match(worker, /p_force: mode === "manual"/);
assert.match(worker, /const sceneCatalog = sceneCatalogError[\s\S]*?\? \[\][\s\S]*?EncounterSceneCatalogEntry/);
assert.match(worker, /Scene metadata is only an optional exact-name hint/);
assert.doesNotMatch(worker, /scene_catalog_unavailable/);
const manualRetryGuard = worker.slice(
  worker.indexOf("// Manual testing never retries terminal failures."),
  worker.indexOf("const { data: claimData", worker.indexOf("// Manual testing never retries terminal failures.")),
);
assert.match(manualRetryGuard, /\.eq\("status", "processing"\)/);
assert.match(manualRetryGuard, /\.eq\("status", "needs_reconciliation"\)/);
assert.match(manualRetryGuard, /\.eq\("status", "pending"\)/);
assert.match(html, /const canRun=pending>0&&!blocked/);
assert.match(html, /失敗紀錄已保留，不會自動重試/);
assert.match(worker, /ENCOUNTER_SCHEDULE_TEST_MODE/);
assert.match(worker, /providerTimeoutMs = 100_000/);
assert.match(worker, /Math\.min\(\s*270_000/);
assert.match(worker, /timeoutMs: ENCOUNTER_SCHEDULE_PROVIDER_TIMEOUT_MS/);
assert.match(worker, /provider_duration_ms: Number\(providerResponse\?\.durationMs \|\| diagnostics\.provider_duration_ms \|\| 0\)/);
assert.match(worker, /provider_duration_ms: measuredProviderDurationMs/);
assert.match(providerAdapter, /durationMs: Date\.now\(\) - startedAt/);
assert.match(worker, /mode === "reconcile_confirm"/);
assert.match(worker, /schedule_provider_outcome_unknown_acknowledged/);
assert.match(html, /encounterScheduleReconciliationItems/);
assert.match(html, /resolve-encounter-schedule-reconciliation/);
assert.match(html, /不會再次呼叫 AI/);
assert.doesNotMatch(worker, /ENCOUNTER_SCHEDULE_TEST_USER_IDS/);
assert.match(worker, /account_is_active_for_user/);
assert.match(worker, /account_deletion_pending/);
assert.match(worker, /accountStatusError/);
assert.match(worker, /source\.author_id/);
assert.match(profileWorker, /account_is_active_for_user/);
assert.match(profileWorker, /account_deletion_pending/);
assert.match(profileWorker, /accountStatusError/);
const profileItemGuardStart = profileWorker.indexOf("if (!item.character_id");
const profileItemGuardEnd = profileWorker.indexOf("const sourceValidation = validateCharacterProfileSourcePayload");
const profileItemGuard = profileWorker.slice(profileItemGuardStart, profileItemGuardEnd);
assert.ok(profileItemGuardStart >= 0 && profileItemGuardEnd > profileItemGuardStart);
assert.match(profileItemGuard, /account_is_active_for_user/);
assert.match(profileItemGuard, /if \(accountActive !== true\)/);
const generatedProfileAt = profileWorker.indexOf("generatedMetadata = generated;");
const postGenerationGuardAt = profileWorker.indexOf("activeAfterGeneration", generatedProfileAt);
const persistProfileAt = profileWorker.indexOf("const status = await completeProfileWithRetry", generatedProfileAt);
assert.ok(
  generatedProfileAt >= 0 && postGenerationGuardAt > generatedProfileAt && persistProfileAt > postGenerationGuardAt,
  "Profile worker must recheck account state after generation and before persistence",
);
const scheduleGenerationStart = worker.indexOf("const generationResults = await Promise.all");
const scheduleGenerationEnd = worker.indexOf("for (const result of generationResults)");
const scheduleGenerationGuard = worker.slice(scheduleGenerationStart, scheduleGenerationEnd);
assert.ok(scheduleGenerationStart >= 0 && scheduleGenerationEnd > scheduleGenerationStart);
assert.match(scheduleGenerationGuard, /account_is_active_for_user/);
assert.ok(
  scheduleGenerationGuard.indexOf("if (accountActive !== true)") < scheduleGenerationGuard.indexOf("let characterPrompt;"),
  "Schedule worker must recheck account state after claim before building prompts or calling the provider",
);
assert.match(worker, /auth\.getUser\(\)/);
assert.match(worker, /test_mode: true/);
assert.match(worker, /mode === "status"/);
assert.match(worker, /status_available/);
assert.match(worker, /scheduled_trigger_requires_service_role/);
assert.match(worker, /provider_request_outcome_unknown|schedule_provider_outcome_unknown/);
assert.doesNotMatch(worker, /reserve_chat_turn|settle_chat_turn/,
  "Schedule generation must not charge a user wallet");
assert.ok(
  worker.indexOf('if (!openRouterKey)') < worker.indexOf('claim_encounter_schedule_batch'),
  "Missing provider secret must not claim or lock schedule jobs",
);
assert.ok(
  worker.indexOf('if (env.get("ENCOUNTER_SCHEDULE_TEST_MODE") !== "true"') <
    worker.indexOf('p_force: mode === "manual"'),
  "Manual force path must remain test-environment gated",
);

assert.match(pipeline, /CREATE TRIGGER character_schedule_descriptions_enqueue_ai[\s\S]*?AFTER INSERT OR UPDATE OF description, author_id OR DELETE/);
assert.match(pipeline, /CREATE TRIGGER characters_enqueue_encounter_schedule_ai[\s\S]*?AFTER INSERT OR UPDATE OF author_id, name, title, intro, race, style, gender, age, tags,[\s\S]*?personality_profile, visibility, review_status, rights_confirmed, deleted_at/);
assert.match(pipeline, /CREATE TRIGGER character_private_info_enqueue_encounter_schedule_ai[\s\S]*?AFTER INSERT OR UPDATE OF author_id, private_info OR DELETE/);
assert.match(pipeline, /'existing_author_schedules', COALESCE\(\([\s\S]*?source_type = 'manual'/);
assert.match(pipeline, /PERFORM public\.enqueue_encounter_schedule_generation_internal\(p_character_id\)/);
assert.match(pipeline, /LEFT JOIN public\.character_schedule_descriptions d/);
assert.doesNotMatch(pipeline, /btrim\(COALESCE\(d\.description, ''\)\) <> ''/,
  "AI schedule generation must support public characters with no author-entered schedule");
assert.match(pipeline, /enqueue_encounter_schedule_generation_internal/);
assert.match(batchSemantics, /v_oldest > v_now - interval '24 hours'/);
assert.ok(batchSemantics.includes("MAX(b.completed_at)"));
assert.ok(!worker.includes("sources.length > 10"));
assert.match(batchSemantics, /v_last_completed > v_now - interval '6 hours'/);
assert.doesNotMatch(batchSemantics, /v_daily_count|daily_limit|four batches per/i);
assert.match(batchSemantics, /schedule_batch_character_count_invalid/);
assert.match(batchSemantics, /remaining_character_count/);
assert.match(worker, /p_characters: \[item\.character\]/);
assert.match(pipeline, /WHEN public\.encounter_schedule_generation_jobs\.status IN[\s\S]*?'pending', 'processing', 'failed', 'needs_reconciliation'[\s\S]*?THEN public\.encounter_schedule_generation_jobs\.queued_at/);
assert.match(pipeline, /CREATE TABLE IF NOT EXISTS public\.encounter_city_weather/);
assert.doesNotMatch(pipeline, /encounter_weather_baseline_2025/, "Illustrative weather must not depend on historical weather imports");
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.get_encounter_city_weather\(\)/);
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.schedule_encounter_weather_weekly_sync\(/);
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.schedule_encounter_weather_hourly_update\(/);
assert.match(pipeline, /0 0 \* \* 0/);
assert.match(pipeline, /55 \* \* \* \*/);
assert.doesNotMatch(pipeline, /schedule_encounter_weather_sync|0 \*\/6 \* \* \*/);
assert.match(pipeline, /FROM public\.get_encounter_city_weather\(\) AS weather/);
assert.match(pipeline, /CREATE TABLE IF NOT EXISTS public\.encounter_scene_registry/);
assert.match(fixedSceneMigration,/Returns only the fourteen permanent A–N city scene anchors/);
assert.match(fixedSceneMigration,/AND r\.is_dynamic IS FALSE/);
assert.match(fixedSceneMigration,/minimum_character_count/);
assert.match(fixedSceneMigration,/publish_encounter_scene_metadata/);
const fixedCityMap = fs.readFileSync("city-map.js", "utf8");
assert.equal((fixedCityMap.match(/class="city-place-marker is-available"/g)||[]).length,14);
assert.doesNotMatch(fixedCityMap,/MAX_DYNAMIC_SCENE_MARKERS|data-dynamic-scene|Math\.hypot\(point\.x-x,point\.y-y\)<120/);
assert.match(pipeline, /minimum_character_count smallint NOT NULL DEFAULT 1/);
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.get_encounter_scene_registry\(\)/);
assert.match(pipeline, /ADD COLUMN IF NOT EXISTS special_event_key text/);
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.resolve_encounter_special_event_key/);
assert.match(pipeline, /special_event_key IS NULL/);
assert.match(generator, /special_events/);
assert.match(generator, /valentines_day/);
assert.match(generator, /lunar_new_year/);
assert.match(generator, /christmas/);
assert.match(generator, /不輸出 no_matching_location、special_events、scenes/);
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.get_encounter_character_schedules\(p_character_ids uuid\[\]\)[\s\S]*?CROSS JOIN LATERAL public\.resolve_encounter_character_schedule/);
assert.match(pipeline, /encounter_greeting text,[\s\S]*?is_outdoor boolean,[\s\S]*?rain_fallback_greeting text,[\s\S]*?variant_weight smallint/);
assert.match(pipeline, /cardinality\(p_character_ids\) BETWEEN 1 AND 10/);
assert.match(pipeline, /count\(DISTINCT c\.id\)/);
assert.match(pipeline, /marker_x BETWEEN 40 AND 1622/);
assert.match(pipeline, /marker_y BETWEEN 40 AND 892/);
assert.match(generator, /地點是否能對應地圖由系統自行判斷/);
assert.match(generator, /不得向模型提供任何地圖地點建議/);
assert.doesNotMatch(generator, /sceneSuggestionText|目前地圖可用地點範例|AI 只會看到少量現有場景/);
assert.match(generator, /scene_description/);
assert.match(generator, /options 為 2–3 個選項，每個選項且只能有 weight, location, activity/);
assert.doesNotMatch(generator, /canonical_scene_keys/);
assert.doesNotMatch(generator, /scene_catalog/);
assert.match(generator, /行程以角色自身日常活動為準/);
assert.match(generator, /ENCOUNTER_SCHEDULE_MAX_HOURLY_BLOCKS_PER_DAY = 24/);
assert.match(generator, /weekday 與 holiday 各自必須完整輸出 24 個逐小時時段/);
assert.match(generator, /activity 與 rain_fallback_activity 各 8–30 個中文字/);
assert.match(generator, /每個時段必須提供 2–3 個選項/);
assert.match(generator, /不同時段獨立抽取/);
assert.match(generator, /每個時段所有選項 weight 必須是 1–99 的整數且總和必須恰好 100/);
assert.match(hourlyScheduleMigration, /character_schedules_ai_hourly_option_unique_idx/);
assert.match(hourlyScheduleMigration, /schedule_hourly_option_weights_must_sum_100/);
assert.match(hourlyScheduleMigration, /v_option_roll/);
assert.match(hourlyScheduleMigration, /hourly-options-v1/);
assert.match(hourlyScheduleMigration, /option_1/);
assert.match(hourlyScheduleMigration, /poyozz-encounter-schedule-v6-hourly-independent-options-2026-11-18/);
assert.match(compactScheduleMigration, /ALTER COLUMN encounter_greeting DROP NOT NULL/);
assert.match(compactScheduleMigration, /DROP CONSTRAINT IF EXISTS character_schedules_rain_fallback_consistency_check/);
assert.match(compactScheduleMigration, /rain_fallback_greeting IS NULL/);
assert.match(compactScheduleMigration, /v_old := '      IF jsonb_array_length\(v_item->''variants''->v_day_type\) > 24 THEN';/);
assert.match(compactScheduleMigration, /v_new := '      IF jsonb_array_length\(v_item->''variants''->v_day_type\) <> 24 THEN';/,
  "Compact migration must transform the previous maximum-24 rule into an exact-24 rule.");
assert.match(compactScheduleMigration, /v_multi_option_hours < 8/);
assert.match(compactScheduleMigration, /DROP FUNCTION IF EXISTS public\.queue_encounter_greeting_pool_backfill/);
assert.match(compactScheduleMigration, /NOT BETWEEN 10 AND 30/);
assert.match(compactScheduleMigration, /poyozz-encounter-schedule-v8-compact-24-hour-options-2026-11-19/);
assert.match(strictHourlyScheduleMigration, /NOT BETWEEN 2 AND 3/);
assert.match(strictHourlyScheduleMigration, /NOT BETWEEN 1 AND 4/);
assert.match(strictHourlyScheduleMigration, /v_old := '      IF v_multi_option_hours < 8 THEN'/);
assert.ok(replayWorkflow.includes("20261119000900_encounter_schedule_strict_hourly_options.sql"));
assert.ok(pendingPriorityMigration.includes("ORDER BY CASE j.status WHEN ''pending'' THEN 0 WHEN ''failed'' THEN 1 ELSE 2 END"));
assert.ok(pendingPriorityMigration.includes("pending_schedule_job_priority_contract_count_unexpected"));
assert.ok(replayWorkflow.includes("20261118074723_prioritize_pending_encounter_schedule_jobs.sql"));
assert.ok(replayWorkflow.includes("20261118074727_encounter_schedule_raw_output_repair.sql"));
assert.ok(replayWorkflow.includes("20261119000100_encounter_schedule_compact_output.sql"));
assert.ok(replayWorkflow.indexOf("20261119000100_encounter_schedule_compact_output.sql") >
  replayWorkflow.indexOf("20261118141805_encounter_schedule_home_aliases_and_sleep_guard.sql"));
assert.ok(replayWorkflow.indexOf("20261119000100_encounter_schedule_compact_output.sql") <
  replayWorkflow.lastIndexOf("replay-encounter-schedule-pipeline.sql"));
assert.match(replaySchedule, /poyozz-encounter-schedule-v9-modern-setting-inference-2026-11-19/);
assert.match(replayEncounterState, /did not inherit current affinity and relationship stage/);
assert.match(replayEncounterState, /retained a pre-generated greeting/);
assert.doesNotMatch(replayEncounterState, /selected from its own greeting pool/);
assert.ok(replayWorkflow.indexOf("20261118074727_encounter_schedule_raw_output_repair.sql") >
  replayWorkflow.indexOf("20261118074723_prioritize_pending_encounter_schedule_jobs.sql"));
assert.ok(replayWorkflow.lastIndexOf("replay-encounter-schedule-output-repair.sql") >
  replayWorkflow.indexOf("20261118074727_encounter_schedule_raw_output_repair.sql"));


assert.match(generator, /唯一根欄位 characters/);
assert.doesNotMatch(generator, /本批次只有 1 位角色使用也可以提出候選/);
assert.doesNotMatch(generator, /shoppingStreetUsers/);
assert.match(pipeline, /schedule_variant_24_hour_coverage_incomplete/);
assert.match(pipeline, /jsonb_array_length\(v_variant->'slots'\) NOT BETWEEN 2 AND 4/);
assert.doesNotMatch(generator, /_24_hour_coverage_incomplete/);
assert.doesNotMatch(generator, /完整 24 小時行程/);
assert.match(sparseScheduleMigration, /NOT BETWEEN 0 AND 4/);
assert.match(sparseScheduleMigration, /NOT BETWEEN 1 AND 4/);
assert.match(sparseScheduleMigration, /daily_canonical_scene_key_contract_count_unexpected/);
assert.match(sparseScheduleMigration, /special_event_canonical_scene_key_contract_count_unexpected/);
assert.doesNotMatch(generator, /scene_not_in_existing_catalog/);
assert.match(publishedSceneResolverMigration, /public\.get_encounter_scene_catalog\(\)/);
assert.match(sceneDescriptionMigration, /location_description text NOT NULL DEFAULT ''/);
assert.match(sceneDescriptionMigration, /scene_description text NOT NULL DEFAULT ''/);
assert.match(sceneDescriptionMigration, /resolve_encounter_scene_location_key/);
assert.match(sceneDescriptionMigration, /publish_encounter_scene_metadata/);
assert.match(sceneDescriptionMigration, /get_encounter_character_schedules_with_scene/);
assert.match(sceneDescriptionMigration, /poyozz-encounter-schedule-v5-natural-locations-scene-descriptions-2026-11-18/);
assert.match(fs.readFileSync("index.html", "utf8") + "\n" + fs.readFileSync("app.js", "utf8"), /get_encounter_character_schedules_with_scene/);
assert.match(fs.readFileSync("city-map.js", "utf8"), /citySceneDescription/);
assert.match(weatherWorker, /forecast_days=7/);
assert.match(weatherWorker, /weeklySync/);
assert.match(weatherWorker, /hourlyUpdate/);
assert.match(weatherWorker, /task==="weekly_sync"/);
assert.match(weatherWorker, /task==="hourly_update"/);
assert.match(weatherWorker, /precipitation_probability/);
assert.match(weatherWorker, /open-meteo\.com/);
assert.doesNotMatch(weatherWorker, /CWA_OPEN_DATA_API_KEY|createEncounterWeather|poyozz_fictional_seasonal/);
assert.doesNotMatch(weatherWorker, /reserve_chat_turn|settle_chat_turn/);
assert.doesNotMatch(pipeline, /SELECT public\.schedule_encounter_schedule_organizer\(true\)/,
  "Migration draft must not activate the hosted cron job automatically");

assert.match(modalRenderer, /id="encounterScheduleTestTools"/);
assert.match(html, /functions\.invoke\('encounter-schedule-organizer',\{body:\{mode:'status'\}\}\)/);
assert.match(html, /fetch\('\/api\/encounter-schedule-organizer'/);
assert.match(html, /loadEncounterScheduleRepairOutputs/);
assert.match(html, /mode:'repair_list'/);
assert.match(html, /mode:\x27repair_draft\x27/);
assert.match(html, /儲存修改（不發布）/);
assert.match(html, /latest_revision_text/);
assert.match(html, /上次發布結果待核對；重新驗證後可再次嘗試發布/);
assert.doesNotMatch(html, /needsReconciliation\?'disabled title="發布結果待核對，暫停發布操作"'/);
assert.match(html, /驗證目前文字並發布/);
assert.match(html, /自動修正後發布/);
assert.match(html, /mode:'repair'/);
assert.match(html, /repair-encounter-schedule-output/);
assert.match(html, /不會再次呼叫 AI/);

assert.match(modalRenderer, /case 'environment':[\s\S]*?void loadEncounterScheduleTestTools\(\)/);
assert.doesNotMatch(html, /kind==='album'&&CHAT_DATA_TEST_MODE/);

console.log("Encounter schedule worker, conditional holidays, existing-scene-only rules, sparse encounter windows, weekly forecast weather, queue triggers, and throttling contracts passed.");


const encounterSession = fs.readFileSync("supabase/functions/encounter-session/index.ts", "utf8");
const sleepingAvailabilityMigration = fs.readFileSync("supabase/migrations/20261118141805_encounter_schedule_home_aliases_and_sleep_guard.sql", "utf8");
const readonlyScheduleMigration = fs.readFileSync("supabase/migrations/20261210080000_make_public_encounter_schedule_reads_readonly.sql", "utf8");
assert.match(generator, /resolveEncounterScheduleAvailability/);
assert.match(generator, /SLEEPING_SCHEDULE_PATTERN/);
assert.match(encounterSession, /resolveEncounterScheduleAvailability\(scheduleRow\.activity, scheduleRow\.scene_description\)/);
assert.match(encounterSession, /character_sleeping_unavailable_for_encounter/);
assert.match(encounterSession, /resolve_encounter_character_schedule_with_scene/);
assert.match(sleepingAvailabilityMigration, /CREATE OR REPLACE FUNCTION public\.resolve_encounter_character_schedule_with_scene/);
assert.match(sleepingAvailabilityMigration, /GRANT EXECUTE ON FUNCTION public\.resolve_encounter_character_schedule_with_scene[^;]*TO service_role/s);
assert.match(sleepingAvailabilityMigration, /JOIN public\.character_schedules AS schedule\s+ON schedule\.id = resolved\.schedule_id/);
assert.match(sleepingAvailabilityMigration, /UPDATE public\.character_schedules/);
assert.match(sleepingAvailabilityMigration, /location_description/);
assert.match(sleepingAvailabilityMigration, /poyozz-encounter-schedule-v7-home-mapping-sleep-availability-2026-11-18/);

assert.match(worldviewTagsMigration, /ADD COLUMN IF NOT EXISTS worldview_tags text\[\]/);
assert.match(worldviewTagsMigration, /encounter_schedule_source_payload/);
assert.match(worldviewTagsMigration, /worldview_tags/);
assert.match(worldviewTagsMigration, /UPDATE OF[\s\S]*worldview_tags/);
assert.match(worldviewTagsMigration, /OR OLD\.worldview_tags IS DISTINCT FROM NEW\.worldview_tags/);
assert.doesNotMatch(worldviewTagsMigration, /DO \$requeue\$|enqueue_encounter_schedule_generation_internal/,
  "Adding worldview metadata must not requeue existing characters or incur AI generation costs");
assert.match(generator, /worldviewTags\.length/);
assert.match(generator, /Unknown legacy characters are no longer blocked/);
assert.match(worker, /postPublishReviewCharacterIds/);
assert.match(worker, /publishedScheduleCharacterIds/);
assert.match(worker, /worldview_post_publish_review_recommended/);
assert.match(generator, /施工、裝修、修繕是既有場所中的動態活動/);
assert.match(generator, /clearlyIndoorConstruction/);
assert.match(generator, /clearlyOutdoorConstruction/);
assert.match(cityMap, /name="worldviewTags" value="modern"/);
assert.match(cityMap, /name="worldviewTags" value="ancient"/);
assert.match(cityMap, /name="worldviewTags" value="fantasy"/);
assert.match(html, /PoyozzCityMap\.renderWorldviewField\(c\)/);
assert.match(html, /worldview_tags: character\.worldviewTags/);
assert.match(cityMap, /data-page="citymap"/);
assert.match(cityMap, /\$\{ICON\.home\}/);
assert.match(cityMap, /\$\{ICON\.create\}/);
assert.match(cityMap, /\$\{ICON\.chat\}/);
assert.match(cityMap, /chatNavUnreadBadge\(\)/);
assert.match(html, /ICON, chatNavUnreadBadge/);
assert.match(cityMap, /\$\{ICON\.shop\}/);
assert.match(cityMap, /\$\{ICON\.profile\}/);
assert.doesNotMatch(cityMap, /data-action="city-traditional">✧/);

assert.match(sleepingAvailabilityMigration, /AS \$schedule\$[\s\S]*?\$schedule\$;/);

assert.match(readonlyScheduleMigration, /CREATE OR REPLACE FUNCTION public\.resolve_encounter_character_schedule_internal/);
assert.match(readonlyScheduleMigration, /p_persist_decision IS TRUE/);
assert.match(readonlyScheduleMigration, /v_decision\.location_key := v_effective_location/);
assert.match(readonlyScheduleMigration, /resolve_encounter_character_schedule_internal\([\s\S]*?false\)/);
assert.match(readonlyScheduleMigration, /resolve_encounter_character_schedule_internal\([\s\S]*?true\s*\)/);
assert.match(replaySchedule, /SET LOCAL ROLE anon/);
assert.match(replaySchedule, /anonymous_public_schedule_preview_readonly/);
assert.match(replaySchedule, /trusted_encounter_resolver_persists_decision/);
assert.match(replayWorkflow, /20261210080000_make_public_encounter_schedule_reads_readonly\.sql/);

