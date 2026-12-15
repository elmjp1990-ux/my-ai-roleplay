import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveStoryTimeContinuity } from "../supabase/functions/_shared/story-time-continuity.mjs";

const fridayNight = "2026-12-11T20:00:00+08:00";
const saturdayNight = "2026-12-12T20:00:00+08:00";
const saturdayMorning = "2026-12-12T07:30:00+08:00";
const sundayMorning = "2026-12-13T08:00:00+08:00";

// Existing group records can store a local date and clock with a space separator.
assert.equal(resolveStoryTimeContinuity("2024-11-15 19:18", "2024-11-15 19:18", "繼續聊天。"), "2024-11-15 19:23");

// Ordinary turns advance by five minutes, including when the model repeats the prior timestamp.
assert.equal(resolveStoryTimeContinuity(fridayNight, fridayNight, "我點點頭，繼續和你聊天。"), "2026-12-11T20:05:00+08:00");

// Explicit clock times narrated in the same turn must advance the saved clock
// even when the model's structured metadata remains stale.
assert.equal(
  resolveStoryTimeContinuity(
    "2026-12-31T15:01:00+08:00",
    "2026-12-31T15:06:00+08:00",
    "",
    "*下午五點二十五分，我整理好桌面。五點三十分，我準時推開辦公室的門。*",
  ),
  "2026-12-31T17:30:00+08:00",
  "The final explicit Chinese clock time in the narrative must synchronize the phone clock.",
);
assert.equal(
  resolveStoryTimeContinuity(
    "2026-12-31T15:01:00+08:00",
    "2026-12-31T15:06:00+08:00",
    "",
    "*下午 5:25，我整理好桌面。下午 5:30，我準時推開辦公室的門。*",
  ),
  "2026-12-31T17:30:00+08:00",
  "Numeric narrated clock times must also synchronize the phone clock.",
);
assert.equal(
  resolveStoryTimeContinuity(
    "2026-12-31T15:01:00+08:00",
    "2026-12-31T15:06:00+08:00",
    "",
    "*下午 5:25，我整理好桌面。五點三十分，我準時推開辦公室的門。*",
  ),
  "2026-12-31T17:30:00+08:00",
  "Mixed numeric and Chinese clock mentions must preserve the actual narrative order.",
);
assert.equal(
  resolveStoryTimeContinuity(
    "2026-12-31T15:01:00+08:00",
    "2026-12-31T15:06:00+08:00",
    "",
    "*昨天晚上十點我們聊了很久。今天下午五點半，我準時離開辦公室。*",
  ),
  "2026-12-31T17:30:00+08:00",
  "Historical clock mentions must not override the current scene's later time.",
);
assert.equal(
  resolveStoryTimeContinuity(
    "2026-12-31T12:10:00+08:00",
    "2026-12-31T12:15:00+08:00",
    "",
    "*昨天我們在餐廳聊到很晚，晚上十點才回家。今天中午一點，我們準備出門。*",
  ),
  "2026-12-31T13:00:00+08:00",
  "Historical clock mentions earlier in the same sentence must be ignored, and 中午一點 must resolve to 13:00.",
);
assert.equal(
  resolveStoryTimeContinuity(
    "2026-12-31T12:10:00+08:00",
    "2026-12-31T12:15:00+08:00",
    "",
    "*中午 1:25，我們抵達餐廳。*",
  ),
  "2026-12-31T13:25:00+08:00",
  "Numeric noon times must resolve to the afternoon hour.",
);
assert.equal(
  resolveStoryTimeContinuity("2026-12-11T09:10:00+08:00", "2026-12-11T09:15:00+08:00", "", "*他出門買了午餐，回來時已接近午休。*"),
  "2026-12-11T09:55:00+08:00",
  "A narrated lunch purchase and return must account for realistic elapsed time even when the model only advances five minutes.",
);
assert.equal(
  resolveStoryTimeContinuity("2026-12-11T09:10:00+08:00", "2026-12-11T10:00:00+08:00", "", "*他買午餐回來，將便當放在桌上。*"),
  "2026-12-11T09:55:00+08:00",
  "The server should not accept a clock that advances less than the narrated event duration.",
);
assert.equal(
  resolveStoryTimeContinuity("2026-12-11T12:00:00+08:00", "2026-12-11T11:55:00+08:00", "我們繼續聊天。"),
  "2026-12-11T12:05:00+08:00",
  "The story clock must never move backward.",
);
assert.equal(
  resolveStoryTimeContinuity("2026-12-11T10:00:00+08:00", "2026-12-11T10:05:00+08:00", "", "他回到座位。", "目前是午休時間"),
  "2026-12-11T11:00:00+08:00",
  "An active lunch-break phone status must not coexist with a morning story clock.",
);
assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-11T20:05:00+08:00", "早餐快吃完了。"), "2026-12-11T20:05:00+08:00");
assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-14T08:00:00+08:00", "早餐快吃完了。"), "2026-12-11T20:05:00+08:00");



 // The reported direction: a valid Dec 29 clock must reject an AI-proposed Jan 27 jump.
 assert.equal(
   resolveStoryTimeContinuity(
     "2026-12-29T18:00:00+08:00",
     "2027-01-27T18:05:00+08:00",
     "今天是12月29日，距離跨年還剩兩天。",
   ),
   "2026-12-29T18:05:00+08:00",
   "A model-proposed Jan 27 date must not override the player's explicit Dec 29 current date.",
 );

 // An explicit current date from the player repairs a stale calendar anchor.
 assert.equal(
   resolveStoryTimeContinuity(
     "2027-01-27T15:00:00+08:00",
     "2026-12-29T18:10:00+08:00",
     "*我看到日期12/29，距離跨年只剩幾天了。*",
   ),
   "2026-12-29T18:10:00+08:00",
   "A player-confirmed current date must repair a stale saved date even when it would otherwise look like a backward jump.",
 );
 assert.equal(
   resolveStoryTimeContinuity(
     "2027-01-27T15:00:00+08:00",
     "2027-01-27T15:05:00+08:00",
     "我想起去年12/29發生的事。",
   ),
   "2027-01-27T15:05:00+08:00",
   "A historical date mention must not reset the current story clock.",
 );
 assert.equal(
   resolveStoryTimeContinuity(
     "2027-01-27T15:00:00+08:00",
     "2027-01-27T15:05:00+08:00",
     "今天是12月29日，距離跨年還剩兩天。",
   ),
   "2026-12-29T15:05:00+08:00",
   "An unqualified December date near January must resolve to the prior year.",
 );

// Going home may account for a short, plausible journey, never an unexplained day.
assert.equal(
  resolveStoryTimeContinuity(fridayNight, "2026-12-11T21:30:00+08:00", "我們一起回家。"),
  "2026-12-11T21:30:00+08:00",
);
assert.equal(resolveStoryTimeContinuity(fridayNight, saturdayNight, "我回家了。"), "2026-12-11T23:00:00+08:00");

// Explicit sleep permits a normal overnight jump, but not multiple unexplained days.
assert.equal(
  resolveStoryTimeContinuity(fridayNight, saturdayMorning, "我洗漱後睡了一覺，醒來了。"),
  saturdayMorning,
);
assert.equal(resolveStoryTimeContinuity(fridayNight, sundayMorning, "我睡了一覺。"), "2026-12-12T10:00:00+08:00");

// Explicitly stated elapsed time is honored within its stated duration.
assert.equal(
  resolveStoryTimeContinuity(fridayNight, "2026-12-11T23:00:00+08:00", "我們等了三個小時。"),
  "2026-12-11T23:00:00+08:00",
);

// Backward movement, unparseable timestamps, and ordinary chat fail closed.
assert.equal(resolveStoryTimeContinuity(saturdayMorning, fridayNight, "我睡了一覺。"), "2026-12-12T21:30:00+08:00");
assert.equal(resolveStoryTimeContinuity(fridayNight, "星期六晚上", "睡了一覺。"), "2026-12-12T10:00:00+08:00");

// The first timestamp can initialize a story that has no saved clock yet.
assert.equal(resolveStoryTimeContinuity("", fridayNight, "開場設定是週五晚上。"), fridayNight);
assert.equal(resolveStoryTimeContinuity("星期三 09:10", "星期三 09:15", "", "*他買午餐回來，將便當放在桌上。*"), "星期三 09:55",
  "Weekday-only clocks must also apply narrated event duration.");
assert.equal(resolveStoryTimeContinuity("星期三 13:15", "星期三 13:15", "繼續聊天。"), "星期三 13:20",
  "Group weekday clocks must advance even when they are not ISO timestamps.");
assert.equal(resolveStoryTimeContinuity("星期三 23:58", "星期三 23:58", "繼續聊天。"), "星期四 00:03",
  "Group weekday clocks must roll over the weekday at midnight.");

assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-11T20:10:00+08:00", "我們繼續聊天。", "大約過了十分鐘。"), "2026-12-11T20:10:00+08:00");
assert.equal(resolveStoryTimeContinuity(fridayNight, fridayNight, "我們繼續聊天。", "大概過了十幾分鐘。"), "2026-12-11T20:15:00+08:00");
const storyEnvelopeSource = readFileSync("supabase/functions/_shared/story-turn-envelope.ts", "utf8");
const groupTurnSource = readFileSync("supabase/functions/group-chat-turn/index.ts", "utf8");
assert.match(storyEnvelopeSource, /options\.currentStoryWorldState\?\.story_time[\s\S]*?resolveStoryTimeContinuity/,
  "Malformed or incomplete single-chat AI metadata must still advance the saved clock.");
assert.match(storyEnvelopeSource, /const storyLocation = boundedText\(rawWorldState\?\.story_location, 120\) \|\|[\s\S]*?options\.currentStoryWorldState\?\.story_location/,
  "Single-chat turns must preserve the previous location when AI omits it.");
assert.match(storyEnvelopeSource, /const storyWorldState = storyTime\s*\?/,
  "A saved story time must not depend on a newly supplied location.");
assert.match(groupTurnSource, /parsed\.speeches\.map\(\(speech: any\) => asText\(speech\.content\)\)/,
  "Group clock duration parsing must include the assistant narrative.");
assert.match(groupTurnSource, /if \(nextStoryWorldState\.storyTime \|\| nextStoryWorldState\.storyLocation\)/,
  "Group story time must persist even when the AI omits its world-state envelope.");
assert.doesNotMatch(groupTurnSource, /if \(parsed\.storyWorldState &&/,
  "Group story-time persistence must not be gated on AI metadata presence.");

console.log("Story time continuity and persistence regression tests passed.");
