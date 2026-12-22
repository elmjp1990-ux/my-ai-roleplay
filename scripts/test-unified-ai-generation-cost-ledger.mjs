import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const helper = readFileSync("supabase/functions/_shared/ai-generation-cost-ledger.ts", "utf8");
const migration = readFileSync("supabase/migrations/20261223130000_unified_ai_generation_cost_ledger.sql", "utf8");
const characterCreate = readFileSync("supabase/functions/ai-character-create/index.ts", "utf8");

assert.match(helper, /ai_generation_cost_ledger/);
assert.match(helper, /billingStatus/);
assert.match(helper, /cost_usd: safeCost\(input\.costUsd\)/);
assert.match(helper, /Logging is best-effort/);
assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
assert.match(migration, /REVOKE ALL ON TABLE public\.ai_generation_cost_ledger FROM PUBLIC, anon, authenticated/);
assert.match(migration, /cost_usd numeric\(20,12\)/);
assert.match(migration, /on conflict \(generation_id\) do nothing/);
assert.match(characterCreate, /character_creation_text/);
assert.match(characterCreate, /character_creation_image/);
assert.match(characterCreate, /recordAiGenerationCost/);
assert.match(characterCreate, /billingStatus:usage\.cost==null\?"pending":"confirmed"/);
console.log("Unified AI cost ledger contract tests passed.");
