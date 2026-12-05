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

Deno.test("preserves 10,000 actual summary characters plus batch labels", () => {
  const fullSummary = "x".repeat(10_000);
  const context = buildStoryMemoryContext([{ batch_number: 1, summary: fullSummary, important: false }]);
  assertEquals(context.summary.includes(fullSummary), true);
  assertEquals(context.summary.length > 10_000, true);
});

Deno.test("preserves multiple batches when their combined summary text fits 10,000 characters", () => {
  const context = buildStoryMemoryContext([
    { batch_number: 1, summary: "甲".repeat(5_000), important: false },
    { batch_number: 2, summary: "乙".repeat(4_000), important: false },
  ]);
  assertEquals(context.summary.includes("甲".repeat(5_000)), true);
  assertEquals(context.summary.includes("乙".repeat(4_000)), true);
});

Deno.test("trims oldest batches only when summary text exceeds 10,000 characters", () => {
  const context = buildStoryMemoryContext([
    { batch_number: 1, summary: "舊".repeat(2_000), important: false },
    { batch_number: 2, summary: "新".repeat(9_000), important: false },
  ]);
  assertEquals(context.summary.includes("舊".repeat(2_000)), false);
  assertEquals(context.summary.includes("新".repeat(9_000)), true);
});

Deno.test("ignores empty summaries and bounds a single oversized summary to 10,000 characters", () => {
  const context = buildStoryMemoryContext([
    { batch_number: 1, summary: "", important: true },
    { batch_number: 2, summary: "x".repeat(11_000), important: false },
  ]);
  assertEquals(context.summary.includes("x".repeat(10_000)), true);
  assertEquals(context.summary.includes("x".repeat(10_001)), false);
  assertEquals(context.importantMemories.length, 0);
});
