import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildRecentPlayerFormatGuidance } from "../supabase/functions/_shared/roleplay-format-learning.mjs";

const canonical = buildRecentPlayerFormatGuidance([]);
assert.match(canonical, /單星號 \*動作、旁白、描述\*包覆/u);
assert.match(canonical, /角色名稱：說出口的話/u);

const consistent = buildRecentPlayerFormatGuidance([
  "*把外套掛好*\n江辰遠：今天辛苦了。",
  "*他替她拉開椅子*\n江辰遠：先坐下吃點東西。",
  "*他看向窗外*\n江辰遠：外面雨好像變大了。",
]);
assert.match(consistent, /單星號/u);
assert.match(consistent, /角色名稱：說出口的話/u);
assert.match(consistent, /先呈現動作／旁白，再接角色對白/u);
assert.match(consistent, /動作／旁白與對白分行呈現/u);

const learnsDominantPattern = buildRecentPlayerFormatGuidance([
  "(整理桌面)「等我一下。」",
  "（把杯子放下）「我知道了。」",
  "*他抬頭看她*\n江辰遠：妳回來了。",
]);
assert.match(learnsDominantPattern, /單星號/u);
assert.match(learnsDominantPattern, /角色名稱：說出口的話/u);
assert.match(learnsDominantPattern, /POYOZZ 相容格式/u);

const inconsistent = buildRecentPlayerFormatGuidance([
  "*動作*\n江辰遠：台詞",
  "(動作)「台詞」",
  "純文字沒有標記",
]);
assert.match(inconsistent, /POYOZZ 預設格式/u);

const onlyLatestThree = buildRecentPlayerFormatGuidance([
  "完全不同的舊格式",
  "*動作一*\n江辰遠：台詞一",
  "*動作二*\n江辰遠：台詞二",
  "*動作三*\n江辰遠：台詞三",
]);
assert.match(onlyLatestThree, /單星號/u);
assert.match(onlyLatestThree, /角色名稱：說出口的話/u);

const shared = await readFile(new URL("../supabase/functions/_shared/roleplay-response-guidelines.ts", import.meta.url), "utf8");
const single = await readFile(new URL("../supabase/functions/chat-turn/index.ts", import.meta.url), "utf8");
const group = await readFile(new URL("../supabase/functions/group-chat-turn/index.ts", import.meta.url), "utf8");
const encounter = await readFile(new URL("../supabase/functions/encounter-turn/index.ts", import.meta.url), "utf8");
assert.match(shared, /單星號 \*旁白、動作\* 包覆/u);
assert.match(shared, /角色名稱：對白/u);
assert.match(single, /historyRows[\s\S]{0,180}filter\(\(row: DbRow\) => row\.role === "user"\)[\s\S]{0,80}slice\(-3\)/u);
assert.match(group, /speaker_type === "user" && row\.turn_id !== turnId/u);
assert.match(group, /buildRecentPlayerFormatGuidance\(recentPlayerMessages\)/u);
assert.match(encounter, /row\.role === "user" && row\.id !== userMessageId/u);
assert.match(encounter, /buildRecentPlayerFormatGuidance\(recentPlayerMessages\)/u);
assert.match(single, /buildRecentPlayerFormatGuidance\(recentPlayerMessages\)/u);
assert.match(group, /deleted_at", null/u);
assert.match(encounter, /deleted_at", null/u);

console.log("Recent player format learning regression tests passed.");
