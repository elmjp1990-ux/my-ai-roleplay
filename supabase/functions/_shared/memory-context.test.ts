import { assertEquals } from "jsr:@std/assert";
import { buildMemoryContext } from "./memory-context.ts";

Deno.test("shared memory engine retains all batches in chronological order", () => {
  const context = buildMemoryContext([
    { batch_number: 11, summary: "最新事件" },
    { batch_number: 5, summary: "較早約定" },
    { batch_number: 6, summary: "重大記憶", important: true },
  ]);
  assertEquals(context.summary.indexOf("較早約定") < context.summary.indexOf("最新事件"), true);
  assertEquals(context.importantMemories.length, 1);
  assertEquals(context.importantMemories[0].text, "重大記憶");
});

Deno.test("shared memory engine preserves 10,000 summary characters excluding batch labels", () => {
  const summary = "x".repeat(10_000);
  const context = buildMemoryContext([{ batch_number: 1, summary }]);
  assertEquals(context.summary.includes(summary), true);
});

Deno.test("shared memory engine trims oldest batches only when the combined text exceeds 10,000", () => {
  const context = buildMemoryContext([
    { batch_number: 1, summary: "舊".repeat(2_000) },
    { batch_number: 2, summary: "新".repeat(9_000) },
  ]);
  assertEquals(context.summary.includes("舊".repeat(2_000)), false);
  assertEquals(context.summary.includes("新".repeat(9_000)), true);
});

Deno.test("shared memory engine promotes manually edited group rows without changing ordinary rows", () => {
  const context = buildMemoryContext([
    { batch_number: 1, summary: "手動修訂", user_edited: true },
    { batch_number: 2, summary: "一般摘要", important: false, user_edited: false },
  ], { promoteUserEdited: true });
  assertEquals(context.importantMemories.length, 1);
  assertEquals(context.importantMemories[0].text, "手動修訂");
});

Deno.test("shared memory engine ignores empty summaries and bounds a single oversized batch", () => {
  const context = buildMemoryContext([
    { batch_number: 1, summary: "", important: true },
    { batch_number: 2, summary: "x".repeat(11_000) },
  ]);
  assertEquals(context.summary.includes("x".repeat(10_000)), true);
  assertEquals(context.summary.includes("x".repeat(10_001)), false);
  assertEquals(context.importantMemories.length, 0);
});
