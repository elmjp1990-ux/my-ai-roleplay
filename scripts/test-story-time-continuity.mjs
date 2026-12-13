import assert from "node:assert/strict";
import { resolveStoryTimeContinuity } from "../supabase/functions/_shared/story-time-continuity.mjs";

const fridayNight = "2026-12-11T20:00:00+08:00";
const saturdayNight = "2026-12-12T20:00:00+08:00";
const saturdayMorning = "2026-12-12T07:30:00+08:00";
const sundayMorning = "2026-12-13T08:00:00+08:00";

// Legacy group clocks use a space separator and must still advance while preserving their format.
assert.equal(resolveStoryTimeContinuity("2024-11-15 19:18", "2024-11-15 19:18", "繼續聊天。"), "2024-11-15 19:23");
assert.equal(resolveStoryTimeContinuity("深夜約23:50", "深夜約23:50", "繼續聊天。"), "深夜約23:55");
assert.equal(resolveStoryTimeContinuity("星期五 23:58", "星期五 23:58", "繼續聊天。"), "星期六 00:03");

// Ordinary turns advance by five minutes, including when the model repeats the prior timestamp.
assert.equal(resolveStoryTimeContinuity(fridayNight, fridayNight, "我點點頭，繼續和你聊天。"), "2026-12-11T20:05:00+08:00");
assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-11T20:05:00+08:00", "早餐快吃完了。"), "2026-12-11T20:05:00+08:00");
assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-14T08:00:00+08:00", "早餐快吃完了。"), "2026-12-11T20:05:00+08:00");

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

assert.equal(resolveStoryTimeContinuity(fridayNight, "2026-12-11T20:10:00+08:00", "我們繼續聊天。", "大約過了十分鐘。"), "2026-12-11T20:10:00+08:00");
assert.equal(resolveStoryTimeContinuity(fridayNight, fridayNight, "我們繼續聊天。", "大概過了十幾分鐘。"), "2026-12-11T20:15:00+08:00");
console.log("Story time continuity regression tests passed.");
