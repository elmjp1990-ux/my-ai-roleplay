import assert from "node:assert/strict";
import fs from "node:fs";

const app=fs.readFileSync("app.js","utf8");
const edge=fs.readFileSync("supabase/functions/ai-character-create/index.ts","utf8");
const billing=fs.readFileSync("supabase/migrations/20261219170000_ai_character_creation_billing.sql","utf8");

assert.match(app,/Number\(\$\('aiImageCount'\)\.value\)\*4/);
assert.match(app,/每張圖片4鑽石/);
assert.match(app,/functions\.invoke\('ai-character-create'/);
assert.match(app,/generated\.personality_profile/);
assert.match(app,/encounterScheduleDescription:generated\.encounter_schedule_description/);
assert.match(app,/phoneSettings:generated\.phone_settings/);
assert.match(app,/尚未上傳圖片/);
assert.match(app,/imageMissingPlaceholder/);
assert.doesNotMatch(app,/AI尚未串接，這次只建立可編輯草稿/);
assert.match(edge,/auth\.getUser\(\)/);
assert.match(edge,/begin_ai_character_creation/);
assert.match(edge,/POYOZZ_DEFAULT_CHAT_MODEL/);
assert.match(edge,/responseFormat:\{type:"json_object"\}/);
assert.ok(edge.includes("https://openrouter.ai/api/v1/images"));
assert.match(edge,/refund\(true\)/);
assert.match(edge,/complete_ai_character_creation/);
assert.match(billing,/base_cost integer NOT NULL CHECK \(base_cost=30\)/);
assert.match(billing,/image_cost integer NOT NULL CHECK \(image_cost=image_count\*4\)/);
assert.match(billing,/FOR UPDATE/);
assert.match(billing,/REVOKE ALL ON FUNCTION public\.begin_ai_character_creation/);
assert.match(billing,/GRANT EXECUTE ON FUNCTION public\.begin_ai_character_creation\(uuid,uuid,integer\) TO service_role/);
console.log("AI character creation contract checks passed.");
