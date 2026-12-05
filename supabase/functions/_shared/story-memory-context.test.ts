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

Deno.test("ignores empty summaries and bounds prompt history size", () => {
  const context = buildStoryMemoryContext([
    { batch_number: 1, summary: "", important: true },
    { batch_number: 2, summary: "x".repeat(7000), important: false },
  ]);
  assertEquals(context.summary.length <= 6000, true);
  assertEquals(context.importantMemories.length, 0);
});
