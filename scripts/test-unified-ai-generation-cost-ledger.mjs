import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const helper = readFileSync("supabase/functions/_shared/ai-generation-cost-ledger.ts", "utf8");
const migration = readFileSync("supabase/migrations/20261223130000_unified_ai_generation_cost_ledger.sql", "utf8");
const characterCreate = readFileSync("supabase/functions/ai-character-create/index.ts", "utf8");
const rawHelper = readFileSync("supabase/functions/_shared/ai-generation-raw-records.ts", "utf8");
const rawMigration = readFileSync("supabase/migrations/20261223140000_ai_generation_raw_records.sql", "utf8");

const openrouter = readFileSync("supabase/functions/_shared/openrouter-chat-completions.ts", "utf8");
const storyTurn = readFileSync("supabase/functions/chat-turn/index.ts", "utf8");
const groupTurn = readFileSync("supabase/functions/group-chat-turn/index.ts", "utf8");
const encounterTurn = readFileSync("supabase/functions/encounter-turn/index.ts", "utf8");
const encounterEvaluation = readFileSync("supabase/functions/encounter-evaluation-worker/index.ts", "utf8");
const memorySummary = readFileSync("supabase/functions/_shared/story-memory-summary.ts", "utf8");
const scheduleOrganizer = readFileSync("supabase/functions/_shared/encounter-schedule-organizer-handler.ts", "utf8");
const memoryAlbum = readFileSync("supabase/functions/memory-album-worker/index.ts", "utf8");

assert.ok(helper.includes("ai_generation_cost_ledger"));
assert.ok(helper.includes("billingStatus"));
assert.ok(helper.includes("cost_usd: safeCost(input.costUsd)"));
assert.ok(helper.includes("value === null || value === undefined || value === \"\""), "unknown costs and token counts must remain NULL, not be coerced to zero");
assert.ok(helper.includes("Logging is best-effort"));
assert.ok(migration.toLowerCase().includes("enable row level security"));
assert.ok(migration.toLowerCase().includes("revoke all on table public.ai_generation_cost_ledger from public, anon, authenticated"));
assert.ok(migration.includes("cost_usd numeric(20,12)"));
assert.ok(migration.toLowerCase().includes("on conflict (generation_id) do nothing"));
assert.ok(characterCreate.includes("character_creation_text"));
assert.ok(characterCreate.includes("character_creation_image"));
assert.ok(characterCreate.includes("recordAiGenerationCost"));
assert.ok(characterCreate.includes("recordAiGenerationRaw"));
assert.ok(characterCreate.includes("provider_request_exception"));
assert.ok(characterCreate.includes("image_provider_request_or_processing_failed"));
assert.ok(characterCreate.includes("imageArchivePayload"));
assert.ok(characterCreate.includes("imageRawRecordWritten"));
assert.ok(rawHelper.includes("ai_generation_raw_records"));
assert.ok(rawMigration.includes("14 days"));
assert.ok(rawMigration.toLowerCase().includes("enable row level security"));
assert.ok(rawMigration.toLowerCase().includes("revoke all on table public.ai_generation_raw_records from public, anon, authenticated"));

assert.ok(openrouter.includes("recordAiGenerationCost") && openrouter.includes("recordAiGenerationRaw"), "shared provider transport must write both unified records");
assert.ok(openrouter.includes("crypto.randomUUID()"), "each actual provider attempt must receive its own generation ID");
for (const [file, feature] of [[storyTurn,"story_chat"],[groupTurn,"group_chat"],[encounterTurn,"encounter_chat"],[encounterEvaluation,"encounter_evaluation"],[memorySummary,"memory_summary"],[scheduleOrganizer,"encounter_schedule"]]) {
  assert.ok(file.includes("telemetryAdmin: admin") && file.includes('telemetryFeatureType: "'+feature+'"'), "OpenRouter callsite must provide admin/user/feature telemetry: "+feature);
}
assert.ok(memoryAlbum.includes("recordAiGenerationCost") && memoryAlbum.includes("recordAiGenerationRaw"), "memory photo worker must write unified cost and raw records");
assert.ok(memoryAlbum.includes("b64_json, ...safeFields"), "raw image response archive must exclude binary base64 payload");
assert.ok(characterCreate.includes('billingStatus:usage.cost==null?"pending":"confirmed"'));
console.log("Unified AI cost ledger contract tests passed.");
