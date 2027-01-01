import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveStoryTimeContinuity } from "../supabase/functions/_shared/story-time-continuity.mjs";

const current = "2026-12-11T20:00:00+08:00";
assert.equal(resolveStoryTimeContinuity(current, current), current,
  "No elapsed time is invented when AI keeps the same timestamp");
assert.equal(resolveStoryTimeContinuity(current, ""), current,
  "Missing AI time preserves the saved clock");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T19:59:00+08:00"), current,
  "Backend rejects backward movement");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-12T20:00:00+08:00", "我們隔天再見"), "2026-12-12T20:00:00+08:00",
  "An explicit player-authored next-day transition may advance the clock");
assert.equal(resolveStoryTimeContinuity(current, "2027-01-27T18:05:00+08:00", "過了兩小時，我們繼續聊天"), "2026-12-11T22:00:00+08:00",
  "An explicit player-authored duration is allowed, but an oversized model jump is clamped");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-12T01:00:00+08:00", "*我們繼續親密互動*"), "2026-12-11T20:15:00+08:00",
  "Intimacy without a player-authored time skip cannot jump several hours");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T22:00:00+08:00", "我們繼續聊天", "過了兩小時，兩人仍坐在沙發上"), "2026-12-11T20:05:00+08:00",
  "AI-generated narration cannot authorize its own explicit two-hour time skip");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T23:00:00+08:00", "我們繼續聊天"), "2026-12-11T20:05:00+08:00",
  "Ordinary conversation is limited to five minutes per turn");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T20:30:00+08:00", "我洗了個澡，然後出來，看到你還在沙發上"), "2026-12-11T20:30:00+08:00",
  "A completed shower may reasonably take up to thirty minutes");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T20:40:00+08:00", "前菜上桌，我們邊吃邊聊天"), "2026-12-11T20:10:00+08:00",
  "A dinner course advances modestly rather than consuming the whole dinner");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T20:40:00+08:00", "我們坐在觀景台看夜景，聊了幾句"), "2026-12-11T20:15:00+08:00",
  "A scenic pause advances by a modest scene-sized interval");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T20:40:00+08:00", "我們只是聊到洗澡這件事"), "2026-12-11T20:05:00+08:00",
  "Mentioning an action without completing it does not grant the action duration");
assert.equal(resolveStoryTimeContinuity("星期三 13:15", "星期四 00:30"), "星期三 13:20",
  "Weekday-only group clocks clamp unexplained overnight jumps to five minutes");
assert.equal(resolveStoryTimeContinuity("星期三 13:15", "星期三 13:45", "我洗了個澡，然後出來"), "星期三 13:45",
  "Weekday-only group clocks allow a completed shower its estimated duration");
assert.equal(resolveStoryTimeContinuity("星期三 13:15", "星期三 15:15", "我們明確等了兩小時"), "星期三 15:15",
  "Weekday-only group clocks honor explicit player-authored durations");
assert.equal(resolveStoryTimeContinuity("星期三 13:15", "星期三 15:15", "我們繼續聊天", "過了兩小時，大家仍在餐桌旁"), "星期三 13:20",
  "Group AI-generated narration cannot authorize its own explicit two-hour time skip");
assert.equal(resolveStoryTimeContinuity("星期三 23:55", "星期四 00:10", "我們繼續聊天"), "星期四 00:00",
  "Weekday-only group clocks can cross midnight by a small realistic interval");
assert.equal(resolveStoryTimeContinuity("星期三 13:15", "星期三 13:10"), "星期三 13:15",
  "Weekday-only group clocks reject backward movement");
assert.equal(resolveStoryTimeContinuity("", current), current,
  "A story with no saved clock may initialize from AI output");
assert.equal(resolveStoryTimeContinuity(current, "not-a-time"), current,
  "Unparseable AI time cannot corrupt an existing saved clock");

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


const singleTurnSource = readFileSync("supabase/functions/chat-turn/index.ts", "utf8");
assert.match(singleTurnSource, /一般聊天或尚未完成的連續場景通常只推進 1～5 分鐘/);
assert.match(singleTurnSource, /長時間跳轉必須由玩家明確提出經過時間或跨日要求/);
assert.match(groupTurnSource, /【群組時間節奏】一般聊天與尚未完成的連續場景通常只推進 1～5 分鐘/);
assert.match(groupTurnSource, /同一段活動持續中不可每回合重新計算整段活動的總時間/);
assert.doesNotMatch(groupTurnSource, /後端只會阻止時間倒退，不限制向前推進/);

console.log("Story time continuity and persistence regression tests passed.");
