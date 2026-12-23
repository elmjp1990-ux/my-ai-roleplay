import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const helper = readFileSync("supabase/functions/_shared/ai-generation-cost-ledger.ts", "utf8");
const migration = readFileSync("supabase/migrations/20261223130000_unified_ai_generation_cost_ledger.sql", "utf8");
const characterCreate = readFileSync("supabase/functions/ai-character-create/index.ts", "utf8");
const rawHelper = readFileSync("supabase/functions/_shared/ai-generation-raw-records.ts", "utf8");
const rawMigration = readFileSync("supabase/migrations/20261223140000_ai_generation_raw_records.sql", "utf8");

assert.ok(helper.includes("ai_generation_cost_ledger"));
assert.ok(helper.includes("billingStatus"));
assert.ok(helper.includes("cost_usd: safeCost(input.costUsd)"));
assert.ok(helper.includes("Logging is best-effort"));
assert.ok(migration.toLowerCase().includes("enable row level security"));
assert.ok(migration.toLowerCase().includes("revoke all on table public.ai_generation_cost_ledger from public, anon, authenticated"));
assert.ok(migration.includes("cost_usd numeric(20,12)"));
assert.ok(migration.toLowerCase().includes("on conflict (generation_id) do nothing"));
assert.ok(characterCreate.includes("character_creation_text"));
assert.ok(characterCreate.includes("character_creation_image"));
assert.ok(characterCreate.includes("recordAiGenerationCost"));
assert.ok(characterCreate.includes("recordAiGenerationRaw"));
assert.ok(rawHelper.includes("ai_generation_raw_records"));
assert.ok(rawMigration.includes("14 days"));
assert.ok(rawMigration.toLowerCase().includes("enable row level security"));
assert.ok(rawMigration.toLowerCase().includes("revoke all on table public.ai_generation_raw_records from public, anon, authenticated"));
assert.ok(characterCreate.includes('billingStatus:usage.cost==null?"pending":"confirmed"'));
console.log("Unified AI cost ledger contract tests passed.");
