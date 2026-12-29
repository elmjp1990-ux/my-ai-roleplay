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
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T20:05:00+08:00"), "2026-12-11T20:05:00+08:00",
  "ordinary chat accepts a small natural clock advance");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-12T20:00:00+08:00"), "2026-12-11T20:10:00+08:00",
  "ordinary dialogue cannot jump to the next day without player-authorized time skip");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-11T22:00:00+08:00", "", "兩人親吻、擁抱，度過兩個小時。"), "2026-12-11T21:00:00+08:00",
  "romantic intimacy is capped at about one hour per turn");
assert.equal(resolveStoryTimeContinuity(current, "2026-12-12T10:00:00+08:00", "我們直接睡到明天早上。", "兩人睡到天亮。"), "2026-12-12T10:00:00+08:00",
  "player-authorized overnight skip permits a realistic overnight time jump");
assert.equal(resolveStoryTimeContinuity(current, "2027-01-27T18:05:00+08:00", "請直接跳到隔天早上。"), "2026-12-12T10:00:00+08:00",
  "explicit player overnight request permits next-morning progression but rejects the AI\u2019s unrelated far-future date");
assert.equal(resolveStoryTimeContinuity("星期三 13:15", "星期四 00:30", "請直接跳到隔天早上"), "星期四 00:30",
  "Weekday-only group clocks accept forward overnight progression");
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

console.log("Story time continuity and persistence regression tests passed.");
