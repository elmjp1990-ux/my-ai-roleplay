import { assertEquals } from "jsr:@std/assert";
import { buildStoryMemoryContext } from "./story-memory-context.ts";

Deno.test("retains all summary batches in chronological order and promotes pinned memories", () => {
  const context = buildStoryMemoryContext([
    { batch_number: 11, summary: "最新事件", important: false, processed_at: "2026-12-04T18:00:00Z" },
    { batch_number: 5, summary: "週六泡溫泉與工地勘查約定", important: false, processed_at: "2026-12-02T17:00:00Z" },
    { batch_number: 6, summary: "等待泡完溫泉後一起吃點心", important: true, processed_at: "2026-12-02T18:00:00Z" },
  ]);
  assertEquals(context.summary.indexOf("週六泡溫泉與工地勘查約定") < context.summary.indexOf("最新事件"), true);
  assertEquals(context.summary.includes("等待泡完溫泉後一起吃點心"), true);
  assertEquals(context.importantMemories.length, 1);
  assertEquals(context.importantMemories[0].text, "等待泡完溫泉後一起吃點心");
});

Deno.test("keeps the full 10,000-character context budget before trimming history", () => {
  const context = buildStoryMemoryContext([
    { batch_number: 1, summary: "甲".repeat(5_000), important: false },
    { batch_number: 2, summary: "乙".repeat(4_000), important: false },
  ]);
  assertEquals(context.summary.includes("甲".repeat(5_000)), true);
  assertEquals(context.summary.includes("乙".repeat(4_000)), true);
  assertEquals(context.summary.length, 9_000 + "【第1批記憶】".length + "【第2批記憶】".length + 1);
});

Deno.test("ignores empty summaries and bounds an oversized prompt to 10,000 characters", () => {
  const context = buildStoryMemoryContext([
    { batch_number: 1, summary: "", important: true },
    { batch_number: 2, summary: "x".repeat(11_000), important: false },
  ]);
  assertEquals(context.summary.length, 10_000);
  assertEquals(context.importantMemories.length, 0);
});
