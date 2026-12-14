import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveStoryTimeContinuity } from "../supabase/functions/_shared/story-time-continuity.mjs";

const fridayNight = "2026-12-11T20:00:00+08:00";
const saturdayMorning = "2026-12-12T07:30:00+08:00";

// Accept forward movement of any duration, including hours and multiple days.
assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-11T20:05:00+08:00"), "2026-12-11T20:05:00+08:00");
assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-11T23:00:00+08:00"), "2026-12-11T23:00:00+08:00");
assert.equal(resolveStoryTimeContinuity("2026-12-31T09:31:00+08:00", "2026-12-31T13:20:00+08:00", "", "正文寫下午一點二十分"), "2026-12-31T13:20:00+08:00");
assert.equal(resolveStoryTimeContinuity(fridayNight, saturdayMorning), saturdayMorning);
assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-20T12:00:00+08:00"), "2026-12-20T12:00:00+08:00");

// Reject equal, backward, malformed, or missing proposals without auto-advancing.
assert.equal(resolveStoryTimeContinuity(fridayNight, fridayNight), fridayNight);
assert.equal(resolveStoryTimeContinuity("2026-12-11T12:00:00+08:00", "2026-12-11T11:55:00+08:00"), "2026-12-11T12:00:00+08:00");
assert.equal(resolveStoryTimeContinuity(saturdayMorning, fridayNight, "睡了一覺"), saturdayMorning);
assert.equal(resolveStoryTimeContinuity(fridayNight, "not-a-time"), fridayNight);
assert.equal(resolveStoryTimeContinuity(fridayNight, ""), fridayNight);

// A date anchor cannot override the monotonicity rule by moving the saved
// story clock backward. Historical date mentions do not affect the clock.
assert.equal(
  resolveStoryTimeContinuity("2027-01-27T15:00:00+08:00", "2026-12-29T18:10:00+08:00", "今天是12月29日"),
  "2027-01-27T15:00:00+08:00",
);
assert.equal(
  resolveStoryTimeContinuity("2027-01-27T15:00:00+08:00", "2027-01-27T15:05:00+08:00", "我想起去年12/29發生的事。"),
  "2027-01-27T15:05:00+08:00",
);

// Legacy weekday clocks accept forward changes and reject backward changes.
assert.equal(resolveStoryTimeContinuity("星期三 09:10", "星期三 13:20"), "星期三 13:20");
assert.equal(resolveStoryTimeContinuity("星期三 23:58", "星期四 00:03"), "星期四 00:03");
assert.equal(resolveStoryTimeContinuity("星期三 13:15", "星期三 09:15"), "星期三 13:15");
assert.equal(resolveStoryTimeContinuity("星期三 09:10", "星期二 23:00"), "星期三 09:10");

// First timestamp initializes a story with no saved clock.
assert.equal(resolveStoryTimeContinuity("", fridayNight), fridayNight);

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
