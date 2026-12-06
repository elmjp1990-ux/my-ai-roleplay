import { parseEncounterTurnOutput } from "../supabase/functions/_shared/encounter-turn-output.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";

const migration = fs.readFileSync("supabase/migrations/20261202130000_relationship_stage_and_status_memory.sql", "utf8");
const initialRelationshipMigration = fs.readFileSync("supabase/migrations/20261202150000_initial_relationship_context_resolution.sql", "utf8");
const sharedAffinityMigration = fs.readFileSync("supabase/migrations/20261120020000_encounter_per_turn_affinity.sql", "utf8");
const frontend = fs.readFileSync("index.html", "utf8") + "\n" + fs.readFileSync("app.js", "utf8");
const cityMap = fs.readFileSync("city-map.js", "utf8");
const encounterScene = fs.readFileSync("encounter-scene.js", "utf8");
const relationshipUi = fs.readFileSync("relationship-status-ui.js", "utf8");
const storyTurn = fs.readFileSync("supabase/functions/chat-turn/index.ts", "utf8");
const encounterTurn = fs.readFileSync("supabase/functions/encounter-turn/index.ts", "utf8");
const storySession = fs.readFileSync("supabase/functions/story-session/index.ts", "utf8");

const stageFor = affinity => {
  if (affinity <= -76) return "hostile";
  if (affinity <= -46) return "dislike";
  if (affinity <= -16) return "wary";
  if (affinity < 15) return "first_meeting";
  if (affinity < 40) return "acquaintance";
  if (affinity < 65) return "close";
  if (affinity < 85) return "intimate";
  return "special";
};

const boundaries = [
  [-100, "hostile"], [-76, "hostile"], [-75, "dislike"],
  [-46, "dislike"], [-45, "wary"], [-16, "wary"],
  [-15, "first_meeting"], [0, "first_meeting"], [14, "first_meeting"],
  [15, "acquaintance"], [39, "acquaintance"], [40, "close"],
  [64, "close"], [65, "intimate"], [84, "intimate"],
  [85, "special"], [100, "special"],
];
for (const [score, expected] of boundaries) {
  assert.equal(stageFor(score), expected, `affinity ${score} must map to ${expected}`);
}
assert.equal(new Set(boundaries.map(([, stage]) => stage)).size, 8);

for (const token of [
  "WHEN p_affinity <= -76 THEN 'hostile'",
  "WHEN p_affinity <= -46 THEN 'dislike'",
  "WHEN p_affinity <= -16 THEN 'wary'",
  "WHEN p_affinity < 15 THEN 'first_meeting'",
  "WHEN p_affinity < 40 THEN 'acquaintance'",
  "WHEN p_affinity < 65 THEN 'close'",
  "WHEN p_affinity < 85 THEN 'intimate'",
  "relationship_status text NOT NULL DEFAULT 'single'",
  "CREATE TABLE IF NOT EXISTS public.relationship_events",
  "relationship_scope_key text NOT NULL",
  "CREATE OR REPLACE FUNCTION public.record_relationship_event",
  "CREATE OR REPLACE FUNCTION public.get_relationship_status",
  "FROM PUBLIC,anon,authenticated",
]) assert.ok(migration.includes(token), `migration missing contract: ${token}`);

assert.match(migration, /relationship_events[\s\S]*?ENABLE ROW LEVEL SECURITY/);
assert.match(initialRelationshipMigration, /'initial_context'/);
assert.match(initialRelationshipMigration, /CREATE OR REPLACE FUNCTION public\.initialize_relationship_status/);
assert.match(initialRelationshipMigration, /relationship_initialization_requires_settled_turn/);
assert.match(initialRelationshipMigration, /Only a never-resolved default single state can be initialized/);
assert.doesNotMatch(initialRelationshipMigration, /SET affinity\s*=/i);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.record_relationship_event\(uuid,uuid,text,text\)[\s\S]*TO service_role/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_relationship_status\(uuid\) TO authenticated/);
assert.match(migration, /confession_accepted/);
assert.match(migration, /relationship_transition_not_allowed/);
assert.match(migration, /affinity_at_event/);
assert.match(migration, /relationship_stage_at_event/);
assert.match(migration, /relationship_event_requires_settled_turn/);
assert.match(migration, /create_story_session_with_relationship\([\s\S]*p_relationship_status text/);

// A linked Story and Encounter must use the same canonical affinity/stage,
// and relationship milestones must update both surfaces in either direction.
assert.match(sharedAffinityMigration, /CREATE OR REPLACE FUNCTION public\.sync_shared_affinity_from_story/);
assert.match(sharedAffinityMigration, /CREATE OR REPLACE FUNCTION public\.sync_shared_affinity_to_story/);
assert.match(sharedAffinityMigration, /v_mode<>'shared'/);
assert.match(sharedAffinityMigration, /UPDATE public\.story_relationship_states r SET affinity=NEW\.affinity,relationship_stage=NEW\.relationship_stage/);
assert.match(sharedAffinityMigration, /CREATE TRIGGER story_relationship_sync_shared_affinity/);
assert.match(sharedAffinityMigration, /CREATE TRIGGER encounter_state_sync_shared_affinity/);
assert.match(migration, /UPDATE public\.encounter_character_state[\s\S]*?relationship_status=v_next_status/);
assert.match(migration, /UPDATE public\.story_relationship_states r[\s\S]*?relationship_status=v_next_status/);
assert.match(migration, /COALESCE\(s\.session_data->>'affinityMode','independent'\)='shared'/);
assert.match(storySession, /if \(affinityMode === "shared"\)/);
assert.match(storySession, /select\("affinity,relationship_stage,relationship_status"\)/);


assert.match(frontend, /dating:'交往中',engaged:'未婚夫妻',married:'夫妻',divorced:'離異'/);
assert.match(frontend, /render\(affinity,stage,variant='compact',relationshipStatus='single'\)/);
assert.match(frontend, /rpc\('get_relationship_status'/);
assert.match(frontend, /storyRelationshipStatus/);
assert.match(cityMap, /row\?\.relationship_status/);
assert.match(encounterScene, /PoyozzRelationshipStatusUI/);
assert.match(relationshipUi, /encounterRelationshipStatus/);
assert.match(relationshipUi, /get_relationship_status/);
assert.match(storyTurn, /relationshipEvents/);
assert.match(storyTurn, /relationshipStatus/);
assert.match(encounterTurn, /relationshipEvents/);
assert.match(encounterTurn, /relationshipStatus/);
assert.match(storySession, /relationship_status/);


const acceptedMilestone = parseEncounterTurnOutput(JSON.stringify({
  reply: "我也願意和你正式交往。",
  relationship_event: {
    event_type: "confession_accepted",
    player_confirmation: "我願意和你交往。",
    character_confirmation: "我也願意和你正式交往。",
  },
}));
assert.deepEqual(acceptedMilestone.relationshipEvent, {
  event_type: "confession_accepted",
  player_confirmation: "我願意和你交往。",
  character_confirmation: "我也願意和你正式交往。",
});
const initialContext = parseEncounterTurnOutput(JSON.stringify({
  reply: "我記得我們已經結婚了。",
  relationship_initialization: {
    relationship_status: "married",
    evidence: "玩家人設：我是他的妻子，已經結婚三年。",
  },
}));
assert.deepEqual(initialContext.relationshipInitialization, {
  relationship_status: "married",
  evidence: "玩家人設：我是他的妻子，已經結婚三年。",
});
const invalidInitialContext = parseEncounterTurnOutput(JSON.stringify({
  reply: "你好。",
  relationship_initialization: { relationship_status: "married", evidence: "妻子" },
}));
assert.equal(invalidInitialContext.relationshipInitialization, undefined);
assert.match(storyTurn, /relationship_initialization/);
assert.match(storyTurn, /initialize_relationship_status/);
assert.doesNotMatch(storyTurn, /關係待確認/);
assert.match(encounterTurn, /relationship_initialization/);
assert.match(encounterTurn, /initialize_relationship_status/);
assert.doesNotMatch(encounterTurn, /關係待確認/);
assert.match(relationshipUi, /unresolved/);
assert.ok(frontend.includes("statusLabels:{unresolved:''"));
assert.ok(storyTurn.includes("sessionPersona.persona"));
assert.ok(encounterTurn.includes("sessionPersona.persona"));
const invalidMilestone = parseEncounterTurnOutput(JSON.stringify({
  reply: "回覆",
  relationship_event: {
    event_type: "unknown_event",
    player_confirmation: "我願意。",
    character_confirmation: "我也願意。",
  },
}));
assert.equal(invalidMilestone.relationshipEvent, undefined);
assert.match(storyTurn, /relationship_event/);
assert.match(storyTurn, /player_confirmation/);
assert.match(encounterTurn, /relationship_event/);
assert.match(encounterTurn, /record_relationship_event/);

console.log("Relationship stage boundaries, persistent status schema, event transitions, and Story/Encounter context contracts passed.");
