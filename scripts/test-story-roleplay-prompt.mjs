import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync("supabase/functions/chat-turn/index.ts", "utf8");
const groupSource = readFileSync("supabase/functions/group-chat-turn/index.ts", "utf8");
assert.ok(source.includes('buildRoleplayResponseGuidelines("single")'), "Single Story endpoint must inject the shared 600-character prompt");
assert.ok(groupSource.includes('buildRoleplayResponseGuidelines("group")'), "Group Story endpoint must inject the shared 600-character prompt");
const start = source.indexOf("const systemTemplate = [");
const end = source.indexOf("].join(\"\\n\");", start);
assert.ok(start >= 0 && end > start, "Story system prompt must exist");
const sharedGuidelines = readFileSync("supabase/functions/_shared/roleplay-response-guidelines.ts", "utf8");
const summarySource = readFileSync("supabase/functions/_shared/story-memory-summary.ts", "utf8");
const encounterSource = readFileSync("supabase/functions/encounter-turn/index.ts", "utf8");
const summarySource = readFileSync("supabase/functions/_shared/story-memory-summary.ts", "utf8");
const prompt = source.slice(start, end) + "\\n" + sharedGuidelines;

const requiredRules = [
  ["main reply targets at least 600 Chinese characters", "至少 600 個中文字元"],
  ["single counts reply and group sums speeches", "群組只計所有 speeches.content 欄位正文合計"],
  ["main reply length excludes phone, world state, affinity and suggestions", "不計 JSON 結構、欄位名稱、手機通知、世界狀態、好感資料、建議回覆"],
  ["long-form narration and dialogue alternate", "動作與對白必須自然交錯"],
  ["sidecar metadata must not take space from the main reply", "附屬資料不得搶走主回覆篇幅"],
  ["short replies are not rejected or refunded", "不得輸出空白，也不可灌水"],
  ["vary paragraph and sentence structures", "連續段落不得沿用相同的句子骨架"],
  ["avoid repeated metaphors and imagery", "不要連續使用相同或近似的譬喻"],
  ["prefer concrete descriptions", "優先寫清楚誰做了什麼"],
  ["character agency; do not flatter the player", "角色不是以滿足玩家、稱讚玩家或認同玩家為唯一目的"],
  ["permit disagreement and boundaries", "允許角色有不同意見、遲疑、拒絕"],
  ["separate spoken dialogue from private thoughts", "只供 AI 理解劇情的內心話"],
  ["do not let characters read the player's mind", "不得讓角色直接引用、回應、猜中或表現得像讀心"],
  ["narration and actions use the UI single-asterisk syntax", "一律使用單星號 *...* 包覆"],
  ["every dialogue line has exactly one speaker prefix", "每一行對白只能有一個發言者前綴"],
  ["NPC dialogue must not inherit the active character prefix", "不可輸出「主角色：NPC：對白」這種雙重標籤"],
];
for (const [label, phrase] of requiredRules) {
  assert.ok(prompt.includes(phrase), `Missing roleplay prompt rule: ${label}`);
}

assert.ok(
  prompt.includes("除非角色人設卡或世界觀明確要求這種詩性／抽象語氣"),
  "Character card/world setting may explicitly authorize an abstract or poetic style",
);
assert.ok(
  prompt.includes("角色實際說出口的對白直接呈現"),
  "Spoken dialogue must remain visually distinct from narration",
);
assert.ok(
  prompt.includes("星號只決定畫面呈現，不代表角色能得知其中資訊"),
  "Asterisks control presentation, not character knowledge",
);
assert.ok(prompt.includes("必須按內容語意判斷") && prompt.includes("角色不得針對玩家星號內的心裡話作答"), "Asterisk-wrapped private thoughts must remain hidden from characters unless externally expressed or observable");
assert.ok(prompt.includes("過去事件只有在已載入的玩家訊息") && prompt.includes("禁止回溯改寫成昨晚"), "Roleplay must require evidence for past events and prohibit invented retrospective claims");
assert.ok(summarySource.includes("每一條摘要或 story_timeline 事件都必須能由本批原始對話直接證明") && summarySource.includes("內心話／私下意圖不能寫成角色已知資訊"), "Memory summary and timeline must use source-grounded events and exclude private thoughts");

const immersiveRules = [
  ["narration and dialogue alternate in paired paragraphs", "必須以「一段動作／敘事 → 一段角色對白」交替呈現"],
  ["sensory detail when appropriate", "視覺、聽覺、觸覺、嗅覺等感官細節"],
  ["physical interaction is limited to character and NPC agency", "玩家一側只可引用玩家已明確寫出的動作"],
  ["clear pronoun subjects", "【代詞主體與段落推進】"],
  ["no circular or stagnant paragraphs", "段落循環或劇情原地踏步"],
  ["no player-action prompt at the ending", "最後一句／最後一段絕對不得以詢問、引導、提示或要求"],
  ["only explicit author-defined mind-reading powers are exceptions", "除非作者角色設定明確賦予角色讀心或其他相應特殊能力"],
];
for (const [label, phrase] of immersiveRules) {
  assert.ok(prompt.includes(phrase), `Missing immersive roleplay rule: ${label}`);
}
assert.ok(
  prompt.includes("結尾應停留在角色自身的動作、對白、情緒、場景變化"),
  "Reply endings must remain in-scene and must not instruct the player",
);

assert.ok(source.includes("suggested_replies 每回合必須提供 3 則") && source.includes("三則都必須依當前劇情寫出具體") && source.includes("不可留空"), "Story must request three non-empty suggestions every turn");
assert.ok(source.includes("玩家動作／旁白使用單星號 *...* 包覆，玩家實際說出口的台詞直接呈現，不加「」、引號或其他包覆符號"), "Story suggestions must use star-wrapped player actions and unquoted dialogue");
assert.ok(!source.includes("玩家可執行的動作搭配玩家會說出口的話，但不得包含角色的旁白"), "Story suggestion contract must not leave action/dialogue formatting ambiguous");
assert.ok(groupSource.includes("對白直接使用自然口語，不加「」、引號或其他包覆符號"), "Group suggestions must not wrap player dialogue in quotation marks");
assert.ok(!groupSource.includes("對白使用自然口語並以「……」呈現"), "Group prompt must not retain the contradictory quoted-dialogue example");
assert.ok(source.includes("phone_events 是每回合必要欄位，不得整個省略"), "Story Phone state must be required every turn");
assert.ok(!source.includes("\\\"phone_events\\\":[]"), "the example JSON must not contradict the required Story Phone payload");
assert.ok(
  source.includes("每則建議都是玩家可以直接送出的內容") && source.includes("不得包含角色的旁白、動作、心理或台詞"),
  "Story suggestions must be directly sendable player-perspective replies, never character narration",
);
assert.ok(
  !prompt.includes("只有在角色確實有動機詢問，或事情需要玩家作出關鍵選擇時才提問"),
  "The former exception allowing player-directed question endings must stay removed",
);

const uiSource = readFileSync("index.html", "utf8") + "\n" + readFileSync("app.js", "utf8");
assert.ok(
  uiSource.includes("Legacy single-asterisk *...* narration remains supported"),
  "The chat UI must preserve single-asterisk narration rendering",
);
assert.doesNotMatch(
  uiSource,
  /Array\.from\(value\)\.length\s*[<>]=?\s*(30|90)/,
  "Story suggestion length is guidance only and must not be a frontend validation rule",
);
assert.ok(
  !uiSource.includes("Array.from(value).length<=80"),
  "The old 80-character Story suggestion limit must be removed",
);
assert.ok(
  !prompt.includes("每次至少包含兩段動作／背景描寫與兩處角色對話"),
  "Do not force repetitive narration/dialogue quotas",
);


assert.ok(sharedGuidelines.includes("互動場景只描寫角色與 NPC 自己的動作"), "shared immersive guidance must restrict physical action to characters and NPCs");
assert.ok(!sharedGuidelines.includes("對方反應／新動作"), "shared immersive guidance must not ambiguously encourage writing the player's reaction");
assert.ok(sharedGuidelines.includes("POYOZZ_PLAYER_AGENCY_BOUNDARY"), "a shared final player-agency contract must exist");
assert.ok(summarySource.includes("每一條摘要或 story_timeline 事件都必須能由本批原始對話直接證明") && summarySource.includes("內心話／私下意圖不能寫成角色已知資訊"), "Memory summary and timeline must use source-grounded events and exclude private thoughts");
assert.ok(encounterSource.includes("相遇模式同樣遵守共享的最高優先規則") && encounterSource.includes("不得回溯寫成既定事實"), "Encounter mode must enforce private-thought boundaries and evidence-based past events");
assert.ok(source.includes("POYOZZ_PLAYER_AGENCY_BOUNDARY"), "single Story must append the final player-agency contract");
assert.ok(groupSource.includes("POYOZZ_PLAYER_AGENCY_BOUNDARY"), "group Story must append the final player-agency contract");
assert.ok(source.lastIndexOf("POYOZZ_PLAYER_AGENCY_BOUNDARY") > source.indexOf('buildRoleplayResponseGuidelines("single")'), "single Story's final agency contract must follow shared roleplay guidance");
assert.ok(groupSource.lastIndexOf("POYOZZ_PLAYER_AGENCY_BOUNDARY") > groupSource.indexOf('"【輸出格式】'), "group Story's final agency contract must follow all output and suggestion instructions");
assert.ok(source.lastIndexOf("POYOZZ_REPLY_FORMAT_PRIORITY") > source.lastIndexOf("POYOZZ_PLAYER_AGENCY_BOUNDARY"), "single Story must end with the highest-priority reply format contract");
assert.ok(groupSource.lastIndexOf("POYOZZ_REPLY_FORMAT_PRIORITY") > groupSource.lastIndexOf("POYOZZ_PLAYER_AGENCY_BOUNDARY"), "group Story must end with the highest-priority reply format contract");

console.log("Story roleplay prompt contracts passed: varied prose, concrete detail, character agency, POV boundaries and single-asterisk narration.");
