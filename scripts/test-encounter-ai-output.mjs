import assert from "node:assert/strict";
import fs from "node:fs";
import { parseEncounterTurnOutput, resolveEncounterStoryTime } from "../supabase/functions/_shared/encounter-turn-output.mjs";
import { findLatestValidRoleplaySuggestions, resolveRoleplaySuggestionSlots } from "../supabase/functions/_shared/roleplay-response-guidelines.ts";

const text = "相遇內容。".repeat(30);
const illustrationId = "11111111-1111-4111-8111-111111111111";
const sceneBackgroundId = "22222222-2222-4222-8222-222222222222";
assert.equal(Array.from(text).length, 150);
const validSuggestions = ["我想了解你剛才為什麼會來這裡，以及你現在的想法，我也想多了解一點。", "如果方便的話，我想陪你做點別的事，看看接下來會發生什麼，也讓我一起參與。", "我先回應你剛剛的話，再問一個和眼前情況有關的小問題，慢慢聊下去。"];

assert.deepEqual(
  parseEncounterTurnOutput(JSON.stringify({ reply: text, suggested_replies: validSuggestions, affinity_delta: 2, illustration_id: illustrationId, scene_background_id: sceneBackgroundId })),
  { reply: text, suggestedReplies: validSuggestions, affinityDelta: 2, illustrationId, sceneBackgroundId },
);
const gameClock = parseEncounterTurnOutput(JSON.stringify({ reply: text, story_time: "星期三 13:15" }));
assert.equal(gameClock.storyTime, "星期三 13:15", "Encounter must parse its persistent in-world clock");
assert.equal(resolveEncounterStoryTime("星期三 13:15", "星期三 13:15"), "星期三 13:20",
  "Ordinary Encounter turns advance the in-world clock by five minutes");
assert.equal(
  resolveEncounterStoryTime("星期三 09:10", "星期三 09:15", "", "*他買午餐回來，將便當放在桌上。*"),
  "星期三 09:55",
  "Encounter must include realistic time for a narrated lunch purchase and return.",
);
assert.equal(resolveEncounterStoryTime("星期三 13:15", "星期三 13:25", "", "大約過了十分鐘。"), "星期三 13:25",
  "Explicit elapsed time in Encounter narration is preserved");
assert.equal(resolveEncounterStoryTime("星期三 23:58", "星期三 23:58"), "星期四 00:03",
  "Encounter clock advances across weekday boundaries");
const initialRelationship = parseEncounterTurnOutput(JSON.stringify({
  reply: text,
  relationship_initialization: {
    relationship_status: "married",
    evidence: "玩家人設：我是這個角色的妻子，已經結婚三年。",
  },
}));
assert.deepEqual(initialRelationship.relationshipInitialization, {
  relationship_status: "married",
  evidence: "玩家人設：我是這個角色的妻子，已經結婚三年。",
});
assert.equal(parseEncounterTurnOutput(JSON.stringify({
  reply: text,
  relationship_initialization: { relationship_status: "married", evidence: "妻子" },
})).relationshipInitialization, undefined);
const initialRelationshipMigration = fs.readFileSync("supabase/migrations/20261202150000_initial_relationship_context_resolution.sql", "utf8");
assert.match(initialRelationshipMigration, /CREATE OR REPLACE FUNCTION public\.initialize_relationship_status/);
assert.match(initialRelationshipMigration, /'initial_context'/);
assert.match(initialRelationshipMigration, /Only a never-resolved default single state can be initialized/);
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: "太短了" })).reply, "太短了", "Short but usable replies must be retained");
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: "" })), null, "Empty reply remains invalid");
const shortValid = "相遇內容。".repeat(15);
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: shortValid, suggested_replies: validSuggestions, affinity_delta: 0 })).reply, shortValid);
const plainTextReply = "角色自然地接續這段相遇，讓對話繼續往前發展。".repeat(3);
assert.equal(parseEncounterTurnOutput(plainTextReply).reply, plainTextReply, "A usable plain-text character reply must not be refunded for missing optional metadata");
assert.equal(parseEncounterTurnOutput("not-json").reply, "not-json", "Plain-text fallback remains usable");
const recoveredReply = "他停下腳步，確認你沒有受傷後，才放低原本緊繃的語氣。";
const truncatedEnvelope = `{"reply":${JSON.stringify(recoveredReply)},"affinity_delta":-2,"illustration_id":"${illustrationId}","scene_background_id":"${sceneBackgroundId}","suggested_replies":[`;
const recovered = parseEncounterTurnOutput(truncatedEnvelope);
assert.equal(recovered.reply, recoveredReply, "A complete reply must survive a truncated optional JSON envelope");
assert.equal(recovered.affinityDelta, -2, "Recover a complete affinity value before a truncated optional field");
assert.equal(recovered.illustrationId, illustrationId, "Recover the AI-selected illustration when its field is complete");
assert.equal(recovered.sceneBackgroundId, sceneBackgroundId, "Recover the AI-selected background when its field is complete");
assert.equal(parseEncounterTurnOutput('{"reply":"尚未完成的字串'), null, "Never expose an incomplete JSON string as a reply");
assert.equal(parseEncounterTurnOutput('{"suggested_replies":["x"],"affinity_delta":1}'), null, "Metadata without a usable reply remains invalid");
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: "相遇內容".repeat(151) })).reply, "相遇內容".repeat(151), "Replies beyond target length must be retained");
assert.equal(parseEncounterTurnOutput("not-json").reply, "not-json", "Plain-text fallback remains usable");
assert.equal(parseEncounterTurnOutput(JSON.stringify(["not", "an", "object"])), null);
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: 123, suggested_replies: validSuggestions, affinity_delta: 0 })), null);
const missingOptionalFields = parseEncounterTurnOutput(JSON.stringify({ reply: text }));
assert.equal(missingOptionalFields.reply, text, "A complete AI reply must be saved when optional metadata is omitted");
assert.equal(missingOptionalFields.affinityDelta, 0, "Missing affinity metadata defaults to neutral");
assert.deepEqual(missingOptionalFields.suggestedReplies, [], "Missing suggestions remain empty instead of inventing fallback choices");
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: text, suggested_replies: validSuggestions })).affinityDelta, 0,
  "Missing affinity metadata must not reject an otherwise valid response");
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: text, suggested_replies: validSuggestions, affinity_delta: 4 })).affinityDelta, 0, "Out-of-range affinity delta must be neutralized without rejecting the reply");
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: text, suggested_replies: validSuggestions, affinity_delta: 1, illustration_id: "invented-id" })).illustrationId, null);

const max = "相遇內容".repeat(75);
assert.equal(Array.from(max).length, 300);
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: max, suggested_replies: validSuggestions, affinity_delta: -1 })).reply, max);
assert.equal(parseEncounterTurnOutput(JSON.stringify({ reply: "相遇內容".repeat(76) })).reply, "相遇內容".repeat(76), "Longer-than-target replies must be retained, not refunded");
const contextualSuggestions = ["我想先問問你剛才在廚房處理蟑螂的狀況，這裡還有其他地方需要一起檢查嗎？", "你膝蓋上沾了不少灰塵，需要我幫你拿毛巾，還是先讓你把手邊工作收尾？", "浴室的濾網換好之後，有沒有什麼日常清潔方式可以避免排水管再次堵塞？"];
const fence = String.fromCharCode(96).repeat(3);
const suggestedOutput = parseEncounterTurnOutput(fence + "json\n" + JSON.stringify({ reply: text, suggested_replies: contextualSuggestions, affinity_delta: -2, illustration_id: illustrationId }) + "\n" + fence);
assert.deepEqual(suggestedOutput.suggestedReplies, contextualSuggestions);
assert.deepEqual(parseEncounterTurnOutput(JSON.stringify({ reply: text, suggested_replies: ["太短", "也太短", "還是太短"], affinity_delta: 1 })).suggestedReplies, ["太短", "也太短", "還是太短"], "Non-empty AI suggestions are preserved instead of silently discarded by a length gate");
assert.deepEqual(parseEncounterTurnOutput(JSON.stringify({ reply: text, suggested_replies: [validSuggestions[0], "太短", validSuggestions[1]], affinity_delta: 1 })).suggestedReplies, [validSuggestions[0], "太短", validSuggestions[1]], "Preserve every non-empty AI suggestion");
assert.deepEqual(parseEncounterTurnOutput(JSON.stringify({ reply: text, suggested_replies: [validSuggestions[0]], affinity_delta: 0 })).suggestedReplies, [validSuggestions[0]], "A single valid suggestion remains a single option");

assert.deepEqual(
  parseEncounterTurnOutput(JSON.stringify({ reply: text, suggested_replies: [validSuggestions[0], "", validSuggestions[2]] })).suggestedReplies,
  [validSuggestions[0], "", validSuggestions[2]],
  "Encounter parser must preserve empty suggestion slot positions for history fallback",
);
const encounterHistory = [
  ["較早第一則", "較早第二則", "較早第三則"],
  ["最新第一則", "", "最新第三則"],
];
assert.deepEqual(findLatestValidRoleplaySuggestions(encounterHistory), ["最新第一則", "較早第二則", "最新第三則"]);
assert.deepEqual(
  resolveRoleplaySuggestionSlots(["本輪第一則", "", "本輪第三則"], findLatestValidRoleplaySuggestions(encounterHistory)),
  ["本輪第一則", "較早第二則", "本輪第三則"],
  "Encounter must preserve fresh non-empty slots and backfill only empty slots from the latest prior non-empty value",
);
assert.deepEqual(
  resolveRoleplaySuggestionSlots(["", "", ""], findLatestValidRoleplaySuggestions([["", "", ""], ["更早第一則", "更早第二則", "更早第三則"]])),
  ["更早第一則", "更早第二則", "更早第三則"],
  "Encounter must continue searching older successful turns when the immediately previous turn is empty",
);


const failedUsageMigration = fs.readFileSync("supabase/migrations/20261119001300_ai_model_usage_failed_encounter_turns.sql", "utf8");
const encounterScene = fs.readFileSync("encounter-scene.js", "utf8");
assert.match(encounterScene, /const processEncounterSpriteBackdrop=/);
assert.match(encounterScene, /\(r\+g\+b\)\/3>=140&&Math.max\(r,g,b\)-Math.min\(r,g,b\)<=42/);
assert.match(encounterScene, /processEncounterSpriteBackdrop\(existingSprite,halfBodyImage\)/);
assert.match(encounterScene, /session\.activeTurnInFlight\?encounterTypingMarkup/);
assert.match(encounterScene, /data-action="encounter-replay-beat"/);
assert.match(encounterScene, /formattedBeat\.html/);

assert.equal((encounterScene.match(/const neutralBackdrop=i=>/g)||[]).length,1,
  'Portrait background-removal algorithm must exist only once');
const endpoint = fs.readFileSync("supabase/functions/encounter-turn/index.ts", "utf8");
const guidelines = fs.readFileSync("supabase/functions/_shared/encounter-response-guidelines.ts", "utf8");
const affinityMigration = fs.readFileSync("supabase/migrations/20261120020000_encounter_per_turn_affinity.sql", "utf8");
assert.match(affinityMigration, /apply_encounter_turn_affinity/);
assert.match(affinityMigration, /affinity_delta BETWEEN -3 AND 3/);
assert.match(affinityMigration, /status='settled'/);
assert.match(affinityMigration, /story_relationship_states/);
assert.match(affinityMigration, /ON CONFLICT DO NOTHING/);
assert.match(affinityMigration, /story_relationship_stage_for_affinity/);
assert.match(affinityMigration, /session_data=jsonb_set/);
assert.match(affinityMigration, /v_mode<>'shared'/);
assert.match(affinityMigration, /affinityMode.*shared/);
assert.match(affinityMigration, /New Encounter sessions inherit the user's canonical relationship/);
assert.match(affinityMigration, /SELECT state\.affinity INTO v_affinity/);
assert.match(affinityMigration, /jsonb_build_object\('affinity',v_affinity,'relationshipStage',v_stage\)/);
assert.match(affinityMigration, /seed_encounter_affinity_from_shared_story/);
assert.match(affinityMigration, /OLD\.session_data->>'affinityMode' IS DISTINCT FROM NEW\.session_data->>'affinityMode'/);
assert.match(endpoint, /apply_encounter_turn_affinity/);
assert.match(endpoint, /affinity_delta/);
assert.match(endpoint, /不得輸出總好感度或關係階段/);
assert.match(endpoint, /恰好三則玩家下一步建議回覆/);
assert.match(endpoint, /suggestedReplies\.length > 0/);
assert.match(endpoint, /sessionMetadataSynced/);
assert.match(endpoint, /select\("updated_at"\)\.maybeSingle\(\)/,
  "Encounter settlement must return the database version after its own session metadata update");
assert.match(endpoint, /sessionUpdatedAt/,
  "Encounter response must include the confirmed session version for the next client save");

const frontend = fs.readFileSync("index.html", "utf8") + "\n" + fs.readFileSync("app.js", "utf8");
const chatSessionSync = fs.readFileSync("chat-session-sync.js", "utf8");
const linkedCss = [...frontend.matchAll(/<link[^>]+>/gi)]
  .filter(match => /rel=["']stylesheet["']/i.test(match[0]))
  .map(match => match[0].match(/href=["']([^"']+)["']/i)?.[1])
  .filter(Boolean)
  .map(file => fs.readFileSync(file.replace('./', ''), 'utf8')).join('\n')
  // Include CSS deferred until a location/character panel is opened.
  + '\n' + fs.readFileSync('city-location-panel.css', 'utf8');
const encounterSceneCss = fs.readFileSync("encounter-scene.css", "utf8");
assert.match(encounterSceneCss, /encounter-dialogue-text em/);
assert.match(encounterSceneCss, /composer-bottom-row\{position:sticky/);
assert.match(frontend, /event\.key!=='Enter'&&event\.key!==' '/);
assert.match(frontend, /event\.target\?\.closest\?\.\('\.encounter-dialogue-replay'\)/);
assert.match(frontend, /encounterMetadataSaved = s\.encounterMode === true && result\.encounter\?\.sessionMetadataSynced === true/);
assert.match(frontend, /s\.cloudUpdatedAt=encounterSessionUpdatedAt/,
  "The client must adopt the version returned by Encounter metadata sync before saving the next turn");
const scene = fs.readFileSync("encounter-scene.js", "utf8");
const sharedRelationshipLabels = "hostile:'敵對',dislike:'反感',wary:'戒備',first_meeting:'初次見面',acquaintance:'熟識',close:'親近',intimate:'親密',special:'特殊羈絆'";
assert.ok(frontend.includes(sharedRelationshipLabels), "All UI surfaces must use the canonical eight relationship labels");
assert.ok(frontend.includes("target.innerHTML = window.PoyozzAffinityUI.render(affinity,row.relationship_stage,'story',session.storyRelationshipStatus);"), "Story chat affinity must render the persistent relationship status");
assert.doesNotMatch(frontend, /好感度進度|poyozz-affinity-meter/, "Relationship chips must not expose numeric progress or a meter");
assert.match(linkedCss, /poyozz-affinity-heart/ , "Relationship chips must include a recognizable heart cue");
assert.match(linkedCss, /is-negative/ , "Negative affinity must use its own dark violet tone");
assert.match(linkedCss, /is-positive/ , "Positive affinity must use its own pink-violet tone");
assert.match(linkedCss, /--affinity-bg:linear-gradient/ , "Affinity chips must use restrained layered jewel-tone styling");
assert.match(frontend, /Number\.isFinite\(score\)&&score<0/ , "Negative affinity tone must follow the signed affinity value");
assert.match(frontend, /Number\.isFinite\(score\)&&score>0/ , "Positive affinity tone must follow the signed affinity value");
assert.doesNotMatch(frontend, /progress\+'%'/, "Story relationship rendering must not reference a missing progress variable");
assert.match(frontend, /encounterAffinity=affinityResult\.affinity/);
assert.match(endpoint, /目前關係狀態：/);
assert.match(endpoint, /目前遊戲內時間/);
assert.match(endpoint, /13:00 是午後/);
assert.match(endpoint, /story_time/);
assert.doesNotMatch(endpoint, /【台灣日期】\\?\{CURRENT_DATE\}/);
assert.ok(scene.includes("PoyozzRelationshipStatusUI?.hydrateEncounterChip(session,affinityChip)"), 'Encounter affinity chip must hydrate persistent relationship status.');
const emptyEncounterMigration = fs.readFileSync("supabase/migrations/20261123140000_encounter_empty_session_no_relationship.sql", "utf8");
assert.match(emptyEncounterMigration, /v_relationship_stage:='stranger'/);
assert.match(emptyEncounterMigration, /v_stage := 'stranger'/);
const sessionCreator = fs.readFileSync("supabase/functions/encounter-session/index.ts", "utf8");
const storySession = fs.readFileSync("supabase/functions/story-session/index.ts", "utf8");
assert.match(storySession, /\.\.\.existingSessionData, affinityMode, affinitySyncVersion: 1/);
assert.match(affinityMigration, /affinityMode.*shared/);
assert.match(affinityMigration, /v_mode<>'shared'/);
const pipeline = fs.readFileSync("supabase/drafts/encounter-schedule-pipeline.sql", "utf8");
const scheduleGeneration = fs.readFileSync("supabase/functions/_shared/encounter-schedule-generation.ts", "utf8");
const sparseScheduleMigration = fs.readFileSync("supabase/migrations/20261118074655_encounter_schedules_allow_unavailable_windows.sql", "utf8");
const publishedSceneResolverMigration = fs.readFileSync("supabase/migrations/20261118074708_resolve_only_published_encounter_scenes.sql", "utf8");
const sceneDescriptionMigration = fs.readFileSync("supabase/migrations/20261118074713_encounter_schedule_scene_descriptions.sql", "utf8");
const compactScheduleMigration = fs.readFileSync("supabase/migrations/20261119000100_encounter_schedule_compact_output.sql", "utf8");
const strictHourlyScheduleMigration = fs.readFileSync("supabase/migrations/20261119000900_encounter_schedule_strict_hourly_options.sql", "utf8");
const naturalLocationScheduleMigration = fs.readFileSync("supabase/migrations/20261122140000_encounter_schedule_natural_locations_and_rain_fallbacks.sql", "utf8");
const replay = fs.readFileSync("supabase/drafts/replay-encounter-schedule-pipeline.sql", "utf8");
const weatherSync = fs.readFileSync("supabase/functions/encounter-weather-sync/index.ts", "utf8");
const cityMap = fs.readFileSync("city-map.js", "utf8");
assert.match(cityMap, /key=String\(user\.uid\)\+\x27:\x27\+characterKey/, "Affinity cache must be isolated by signed-in user");
const evaluationWorker = fs.readFileSync("supabase/functions/encounter-evaluation-worker/index.ts", "utf8");
const evaluationScheduler = fs.readFileSync("supabase/drafts/schedule-encounter-evaluation-worker.sql", "utf8");
const scheduleOrganizer = fs.readFileSync("supabase/functions/_shared/encounter-schedule-organizer-handler.ts", "utf8");

assert.equal((pipeline.match(/^BEGIN;$/gm) || []).length, 1, "Encounter SQL draft must contain one transaction start");
assert.equal((pipeline.match(/^COMMIT;$/gm) || []).length, 1, "Encounter SQL draft must contain one transaction end");
assert.doesNotMatch(pipeline, /IF auth\.role\(\) <> 'service_role'/,
  "Encounter schedule SECURITY DEFINER RPCs must reject missing JWT role claims");
assert.doesNotMatch(pipeline, /encounter_weather_baseline_2025|O-A0001-001|O-A0002-001|CWA_OPEN_DATA_API_KEY/);
assert.ok(pipeline.includes("CHECK (asset_path ~ '^([.]/|/)[A-Za-z0-9_./-]+$')"));
// Weather cache now uses a weekly forecast; the old fictional generator contract is retired.
const weeklyWeatherMigration = fs.readFileSync("supabase/migrations/20261123170000_encounter_weekly_weather_hourly.sql", "utf8");
assert.match(weeklyWeatherMigration, /encounter_city_weather_forecast_hourly/);
assert.match(weeklyWeatherMigration, /DROP FUNCTION IF EXISTS public\.schedule_encounter_weather_sync\(boolean\)/);
assert.match(weeklyWeatherMigration, /v_cron_schedule := '0 0 \* \* 0'/);
assert.match(weeklyWeatherMigration, /v_cron_schedule := '55 \* \* \* \*'/);
assert.match(weatherSync, /forecast_days=7/);
assert.match(weatherSync, /open-meteo\.com/);
assert.match(weatherSync, /weeklySync/);
assert.match(weatherSync, /hourlyUpdate/);
assert.doesNotMatch(weatherSync, /CWA_OPEN_DATA_API_KEY|poyozz_fictional_seasonal/);
assert.match(cityMap, /CITY_MAP_WEATHER_CACHE_TTL_MS = 50 \* 60 \* 1000/);
assert.match(cityMap, /get_encounter_city_weather_v2/);
assert.doesNotMatch(cityMap, /get_encounter_city_weather\(\)/);
assert.match(cityMap, /CITY_MAP_SCENES_CACHE_TTL_MS = 30 \* 60 \* 1000/);
assert.match(cityMap, /CITY_MAP_SCENES_CACHE_TTL_MS = 30 \* 60 \* 1000/);
assert.match(pipeline, /ORDER BY r\.display_order, r\.location_key\s+LIMIT 3/);
assert.match(pipeline, /ADD COLUMN IF NOT EXISTS special_event_key text/);
assert.match(pipeline, /schedule_schema_version.*poyozz-encounter-schedule-v3-relationship-greetings-2026-11-17/);
assert.match(replay, /schedule_source_version_smoke/);
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.resolve_encounter_special_event_key/);
assert.match(pipeline, /UPDATE public\.taiwan_calendar_days[\s\S]*?holiday_name = NULL[\s\S]*?週末假期/);
assert.match(pipeline, /variant_key = 'special'\s+AND special_event_key IN/);
assert.match(pipeline, /AND s\.special_event_key IS NULL/);
assert.match(pipeline, /CREATE TABLE IF NOT EXISTS public\.encounter_schedule_weather_decisions/);
assert.match(pipeline, /scheduled_end_at timestamptz NOT NULL/);
assert.match(pipeline, /DELETE FROM public\.encounter_schedule_weather_decisions[\s\S]*?scheduled_end_at < \(p_at - interval '2 days'\)/);
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.resolve_encounter_character_schedule[\s\S]*?LANGUAGE plpgsql\s+VOLATILE/);
assert.match(pipeline, /CREATE FUNCTION public\.get_encounter_character_schedule[\s\S]*?LANGUAGE sql\s+VOLATILE/);
assert.match(pipeline, /CREATE FUNCTION public\.get_encounter_character_schedules[\s\S]*?LANGUAGE sql\s+VOLATILE/);
assert.match(pipeline, /CREATE OR REPLACE FUNCTION public\.get_encounter_character_schedules[\s\S]*?LANGUAGE sql\s+VOLATILE/);
assert.match(replay, /DO \$special_event_schedule_smoke\$/);
assert.match(replay, /generic public holiday schedule was not selected for a named holiday/);
assert.match(scheduleGeneration, /special_events/);
assert.match(scheduleGeneration, /lunar_new_year/);
assert.match(scheduleGeneration, /不輸出 no_matching_location、special_events、scenes/);
assert.match(scheduleGeneration, /行程以角色自身日常活動為準/);
assert.match(scheduleGeneration, /地點是否能對應地圖由系統自行判斷/);
assert.match(scheduleGeneration, /不得向模型提供任何地圖地點建議/);
assert.match(scheduleGeneration, /characterCount <= 20/);
assert.doesNotMatch(scheduleGeneration, /sceneSuggestionText|目前地圖可用地點範例|AI 只會看到少量現有場景/);
assert.match(scheduleGeneration, /scene_description/);
assert.match(scheduleGeneration, /options 為 2–3 個選項/);
assert.match(scheduleGeneration, /唯一根欄位 characters/);
assert.match(scheduleGeneration, /不輸出 no_matching_location、special_events、scenes/);
assert.doesNotMatch(scheduleGeneration, /canonical_scene_keys|scene_catalog/);
assert.match(sceneDescriptionMigration, /location_key DROP NOT NULL/);
assert.match(sceneDescriptionMigration, /location_description text NOT NULL DEFAULT ''/);
assert.match(sceneDescriptionMigration, /scene_description text NOT NULL DEFAULT ''/);
assert.match(sceneDescriptionMigration, /resolve_encounter_scene_location_key/);
assert.match(sceneDescriptionMigration, /get_encounter_character_schedules_with_scene/);
assert.match(frontend, /get_encounter_character_schedules_with_scene/);
assert.match(cityMap, /citySceneDescription/);
assert.doesNotMatch(cityMap, /場景情境/);
assert.doesNotMatch(scheduleOrganizer, /dynamic_scene_limit_or_sharing_invalid|get_encounter_dynamic_scene_usage/);
assert.match(sparseScheduleMigration, /NOT BETWEEN 0 AND 4/);
assert.match(sparseScheduleMigration, /NOT BETWEEN 1 AND 4/);
assert.match(sparseScheduleMigration, /schedule_variant_24_hour_coverage_incomplete/);
assert.match(sparseScheduleMigration, /schedule_special_event_24_hour_coverage_incomplete/);
assert.match(publishedSceneResolverMigration, /public\.get_encounter_scene_catalog\(\)/);
assert.match(publishedSceneResolverMigration, /Newly enabled scenes automatically expose matching stored slots/);

assert.match(failedUsageMigration, /DROP CONSTRAINT IF EXISTS ai_model_usage_generation_fields_check/);
assert.match(failedUsageMigration, /assistant_message_id IS NOT NULL OR status = 'failed'/);
assert.match(failedUsageMigration, /generation_type = 'chat_response'/);
assert.match(endpoint, /requestOpenRouterChatCompletion/);
assert.match(endpoint, /POYOZZ_DEFAULT_CHAT_MODEL/);
assert.match(endpoint, /reserve_encounter_chat_turn/);
assert.match(endpoint, /releaseGenerationClaim/);
assert.match(endpoint, /refundEncounterTurn/);
assert.equal((endpoint.match(/admin\.rpc\(["\']refund_chat_turn["\']/g) || []).length, 1, "Refund logic must be centralized");
assert.match(endpoint, /findPrivateContextLeak/);
assert.match(endpoint, /record_encounter_session_turn_evidence/);
assert.match(endpoint, /settle_chat_turn/);
assert.doesNotMatch(endpoint, /demoReply/);
assert.ok(
  endpoint.indexOf('if (!openRouterKey)') < endpoint.indexOf('reserve_encounter_chat_turn'),
  "Missing OpenRouter credentials must fail before wallet reservation",
);
assert.match(endpoint, /provider_generation_outcome_unknown/);
assert.match(endpoint, /provider_request_refund/);
assert.doesNotMatch(endpoint, /classifyProviderFailure/);
assert.match(endpoint, /generation_already_claimed/);
assert.match(guidelines, /60～300 字元/);
assert.match(guidelines, /buildRoleplayResponseGuidelines\(["']single["']\)/);
assert.match(frontend, /ENCOUNTER_DISCOVERY_SENTINEL/);
const groupEndpoint = fs.readFileSync("supabase/functions/group-chat-turn/index.ts", "utf8");
const groupSummarySource = fs.readFileSync("supabase/functions/_shared/story-memory-summary-source.mjs", "utf8");
assert.ok(frontend.includes("const ENCOUNTER_CONTINUE_SENTINEL = GROUP_CONTINUE_SENTINEL;"),
  "Encounter blank-send continuation must reuse the existing shared continuation sentinel");
assert.match(groupEndpoint, /\["__GROUP_CONTINUE__", "（請接續目前的故事。）"\]\.includes\(content\)/,
  "Group chat must recognize the existing blank-send sentinel without treating it as player dialogue");
assert.match(groupEndpoint, /!\["__GROUP_CONTINUE__", "（請接續目前的故事。）"\]\.includes\(message\)/,
  "Group format learning must exclude blank continuation events from player-format samples");
assert.match(groupSummarySource, /\["__GROUP_CONTINUE__", "（請接續目前的故事。）"\]\.includes\(rawContent\)/,
  "Group memory summaries must preserve continuation events as system context");
assert.ok(frontend.includes("const ENCOUNTER_CONTINUE_SENTINEL = GROUP_CONTINUE_SENTINEL;"),
  "Encounter blank-send continuation must reuse the existing shared continuation sentinel");
assert.ok(frontend.includes("const GROUP_CONTINUE_SENTINEL = '（請接續目前的故事。）';"),
  "The canonical blank-send continuation sentinel must remain unchanged");
assert.match(frontend, /text = s\.encounterMode && !encounterHasStarted \? ENCOUNTER_DISCOVERY_SENTINEL : ENCOUNTER_CONTINUE_SENTINEL/);
assert.doesNotMatch(frontend, /poyozz-encounter-opening-choice/);
assert.doesNotMatch(scene, /encounter-first-turn-hint/);
assert.match(scene, /先跟'\+characterName\+'打招呼/);
assert.match(scene, /留空發送，角色會繼續說下去/);
assert.doesNotMatch(frontend, /<details class="suggestions-panel" open>/);
assert.doesNotMatch(frontend, /我稍微停下動作，認真看向你/);
assert.match(cityMap, /findResumableEncounterSession=async/);
assert.match(cityMap, /Number\(row\.encounter_left_at\)>0/);
assert.match(cityMap, /loadCloudChatSessions\(user,\{onlySessionId:candidate\.id,listPage:false\}\)/);
assert.doesNotMatch(scene, /PoyozzEncounterSessionResume/);
assert.match(frontend, /loadCloudChatSessions,/);
assert.match(chatSessionSync, /session_encounter_summary:session_data->>encounterSummary/);
assert.match(endpoint, /玩家與現場角色關係/);
assert.match(endpoint, /suggested_replies/);
assert.match(endpoint, /suggested_replies: parsedOutput\.suggestedReplies/);
assert.match(endpoint, /select\("id,content,role,affinity_delta,suggested_replies"\)/);
assert.match(endpoint, /saved\.suggested_replies/);
assert.match(scene, /const hasStarted=!!raw/);
assert.match(frontend, /const encounterHasStarted = s\.encounterMode && \(s\.messages \|\| \[\]\)\.some\(message =>/);
assert.match(frontend, /message\?\.role === 'user'/,
  "An initial system opening must not count as a player turn for the first blank Encounter send.");
assert.doesNotMatch(scene, /encounter-intro-card|encounter-intro-choice|encounter-start-button/);
assert.match(scene, /留空發送，角色會繼續說下去/);
assert.match(endpoint, /ENCOUNTER_DISCOVERY_SENTINEL/);
assert.match(endpoint, /ENCOUNTER_DISCOVERY_CONTEXT/);
assert.match(endpoint, /ENCOUNTER_CONTINUE_CONTEXT/);
assert.match(endpoint, /openingMessage = asRow\(asRow\(session\.session_data\)\.openingMessage\)/);
assert.match(endpoint, /encounterSchedule/);
assert.doesNotMatch(endpoint, /from\(["']encounter_session_lifecycle["']\)/);
assert.match(sessionCreator, /snapshot\.encounterSchedule = scheduleSnapshot/);
assert.doesNotMatch(sessionCreator, /snapshot\.encounterGreeting/);
assert.match(sessionCreator, /availableIllustrations/);
assert.match(sessionCreator, /availableSceneBackgrounds/);
assert.match(endpoint, /resolveEncounterVisuals/);
assert.match(endpoint, /encounter_turn_visuals/);
assert.match(endpoint, /sceneBackgroundPath/);
assert.match(pipeline, /CREATE TABLE IF NOT EXISTS public\.encounter_scene_backgrounds/);
assert.match(pipeline, /CREATE TABLE IF NOT EXISTS public\.encounter_turn_visuals/);
assert.match(pipeline, /v_schedule_day::smallint,\s*v_day_type/);
assert.match(pipeline, /CREATE TABLE IF NOT EXISTS public\.encounter_schedule_weather_decisions/);
assert.match(pipeline, /ON CONFLICT ON CONSTRAINT encounter_schedule_weather_decisions_pkey DO NOTHING/);
assert.match(pipeline, /SELECT \* INTO v_decision[\s\S]*?FROM public\.encounter_schedule_weather_decisions/);
assert.match(pipeline, /v_decision\.location_key/);
assert.match(pipeline, /v_decision\.activity/);
assert.match(pipeline, /v_decision\.encounter_greeting/);
assert.match(pipeline, /v_decision\.is_outdoor/);
assert.match(pipeline, /LANGUAGE plpgsql\s+VOLATILE/);
assert.match(pipeline, /LANGUAGE sql\s+VOLATILE/);
assert.match(replay, /DO \$rainy_schedule_resolution_smoke\$/);
assert.match(replay, /rainy outdoor schedule did not resolve to its indoor fallback/);
assert.doesNotMatch(replay, /dry outdoor schedule did not resolve to its original location/);
assert.match(replay, /must not remain at its original outdoor location/);
assert.match(replay, /rain stop must not move an active slot back to its original outdoor location/);
assert.match(replay, /the next schedule must make a fresh weather decision/);
assert.match(pipeline, /encounter-default-scene\.webp/);
assert.match(pipeline, /REFERENCES public\.character_illustrations\(id\)/);
assert.match(endpoint, /illustration_id/);
const encounterOutputFormat = endpoint.slice(endpoint.indexOf("【輸出格式】")).split(String.fromCharCode(92) + '"' ).join('"');
assert.match(encounterOutputFormat, /"reply".*"affinity_delta".*"illustration_id".*"scene_background_id".*"suggested_replies"/s, "Required affinity and visual metadata must precede optional suggestions");
assert.match(endpoint, /scene_background_id/);
assert.match(scene, /session\?\.encounterVisuals/);
assert.match(scene, /hydrateEncounterGalleryIllustration\(character\.id,selectedIllustrationId\|\|null\)/,
  "Encounter gallery fallback must hydrate the selected illustration lazily when the dedicated sprite is unavailable");
assert.doesNotMatch(frontend, /poyozz-encounter-opening-choice/);
assert.match(compactScheduleMigration, /ALTER COLUMN encounter_greeting DROP NOT NULL/);
assert.match(compactScheduleMigration, /DELETE FROM public\.encounter_character_greeting_pools/);
assert.match(compactScheduleMigration, /schedule_hourly_too_few_multi_option_hours/);
assert.match(strictHourlyScheduleMigration, /NOT BETWEEN 2 AND 3/);
assert.match(strictHourlyScheduleMigration, /NOT BETWEEN 1 AND 4/);
assert.match(strictHourlyScheduleMigration, /v_old := '      IF v_multi_option_hours < 8 THEN'/);
assert.match(strictHourlyScheduleMigration, /pg_catalog\.replace\(v_definition, v_old, ''\)/);
assert.match(compactScheduleMigration, /create_encounter_session_with_lifecycle/);
assert.match(compactScheduleMigration, /''affinity'', v_affinity/);
assert.match(compactScheduleMigration, /''relationshipStage'', v_relationship_stage/);
assert.match(compactScheduleMigration, /DROP FUNCTION IF EXISTS public\.queue_encounter_greeting_pool_backfill/);
assert.match(endpoint, /String\(affinity\)/);
assert.match(endpoint, /ENCOUNTER_LOCATION_LABELS/);
assert.doesNotMatch(sessionCreator, /character_stories/);
assert.match(scheduleGeneration, /24 個逐小時時段/);
assert.match(scheduleGeneration, /每個時段必須提供 2–3 個選項/);
assert.match(scheduleGeneration, /8–30 個中文字/);
assert.match(naturalLocationScheduleMigration, /NOT BETWEEN 1 AND 20/);
assert.match(naturalLocationScheduleMigration, /NOT BETWEEN 8 AND 30/);
assert.match(naturalLocationScheduleMigration, /schedule_hourly_option_rain_fallback_missing/);
assert.doesNotMatch(scheduleGeneration, /greeting_pool_count_invalid|relationship_greetings/);
assert.match(endpoint, /目前好感度/);
assert.match(evaluationWorker, /POYOZZ_DEFAULT_CHAT_MODEL/);
assert.match(evaluationWorker, /settle_encounter_session/);
assert.match(evaluationWorker, /buildTranscript/);
assert.match(evaluationScheduler, /COALESCE\(auth\.role\(\), ''\) <> 'service_role'/);
assert.match(evaluationScheduler, /PERFORM public\.enqueue_due_encounter_evaluations\(50\)/,
  "The cron dispatcher must enqueue expired scenes before calling the worker");
assert.match(evaluationScheduler, /DO \$dispatch\$/);
assert.match(evaluationScheduler, /poyozz-encounter-evaluation-worker/);

// Schedule organizer runs a single-character test batch and persists only
// sanitized structural/validation diagnostics, never the provider response body.
assert.match(scheduleOrganizer, /ENCOUNTER_SCHEDULE_BATCH_SIZE = 1/);
assert.match(scheduleOrganizer, /schedule_output_root_invalid/);
assert.match(scheduleOrganizer, /schedule_output_characters_invalid/);
assert.match(scheduleOrganizer, /schedule_output_scenes_invalid/);
assert.match(scheduleOrganizer, /schedule_output_unknown_root_fields/);
assert.match(scheduleOrganizer, /output_root_keys/);
assert.match(scheduleOrganizer, /output_unknown_root_keys/);
assert.match(scheduleOrganizer, /validation_errors: safeErrors/);
assert.match(scheduleOrganizer, /schedule_character_validation_failed/);
assert.match(scheduleOrganizer, /schedule_character_publish_failed/);
assert.match(scheduleOrganizer, /response_body_length/);
assert.doesNotMatch(scheduleOrganizer, /providerResponse\.result\.text\s*[,}]/,
  "Raw provider output must not be written into usage diagnostics");

console.log("Encounter AI output, billing safety, first-turn discovery, compact schedules, and scene-settlement contract tests passed.");

const normalizedEncounter = parseEncounterTurnOutput(JSON.stringify({
  reply: "*他抬眼看向妳。*\n你哥：我先去休息了。\n*我哥擺了擺手，然後說*\n我就不了，我太累了先去洗洗睡了。\n*他回頭看向妳。*\n好了，應該能再戰一陣子了。"
}), "顧言");
assert.equal(
  normalizedEncounter.reply,
  "*他抬眼看向妳。*\n你哥：我先去休息了。\n*我哥擺了擺手，然後說*\n你哥：我就不了，我太累了先去洗洗睡了。\n*他回頭看向妳。*\n顧言：好了，應該能再戰一陣子了。",
  "Fresh Encounter dialogue keeps NPC lines separate from the active character"
);
