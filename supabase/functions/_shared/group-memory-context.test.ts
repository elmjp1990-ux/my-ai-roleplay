import { assertEquals } from "jsr:@std/assert";
import { buildPromptVariableValues } from "./prompt-context.ts";
import { buildGroupMemoryContext, getGroupHistoryLimit, isCurrentGroupMemorySummary } from "./group-memory-context.ts";

Deno.test("shared-scene group memory uses every retained batch in chronological order", () => {
  const context = buildGroupMemoryContext("shared", [
    { batch_number: 3, summary: "第三批最新事件", important: false },
    { batch_number: 1, summary: "第一批舊約定", important: false },
    { batch_number: 2, summary: "第二批重大記憶", important: true },
  ]);
  assertEquals(context.summary.indexOf("第一批舊約定") < context.summary.indexOf("第三批最新事件"), true);
  assertEquals(context.summary.includes("第二批重大記憶"), true);
  assertEquals(context.importantMemories.length, 1);
  assertEquals(context.importantMemories[0].text, "第二批重大記憶");
});

Deno.test("manually edited group summaries are promoted through the shared important-memory path", () => {
  const context = buildGroupMemoryContext("shared", [
    { batch_number: 1, summary: "玩家手動修訂的舊記憶", important: false, user_edited: true },
    { batch_number: 2, summary: "普通摘要", important: false, user_edited: false },
  ]);
  assertEquals(context.importantMemories.length, 1);
  assertEquals(context.importantMemories[0].text, "玩家手動修訂的舊記憶");
});

Deno.test("separate-scene groups never receive group-wide memory", () => {
  const context = buildGroupMemoryContext("separate", [
    { batch_number: 2, summary: "不可跨場景共享的內容", important: true },
    { batch_number: 1, summary: "另一場景的珍藏內容", user_edited: true },
  ]);
  assertEquals(context.summary, "");
  assertEquals(context.importantMemories.length, 0);
  assertEquals(getGroupHistoryLimit("separate", true, false), 40);
});

Deno.test("group history reduction still requires a current summary and healthy lookup", () => {
  const batchOne = { batch_number: 1, summary: "第一批摘要" };
  const batchTwo = { batch_number: 2, summary: "第二批摘要" };
  assertEquals(isCurrentGroupMemorySummary(batchOne, 9), true);
  assertEquals(isCurrentGroupMemorySummary(batchOne, 10), false);
  assertEquals(isCurrentGroupMemorySummary(batchTwo, 10), true);
  assertEquals(isCurrentGroupMemorySummary(batchTwo, 14), true);
  assertEquals(isCurrentGroupMemorySummary(batchTwo, 15), false);
  assertEquals(isCurrentGroupMemorySummary(null, 15), false);
  assertEquals(getGroupHistoryLimit("shared", true, false), 24);
  assertEquals(getGroupHistoryLimit("shared", false, false), 40);
  assertEquals(getGroupHistoryLimit("shared", true, true), 40);
});

Deno.test("group memory uses the same prompt formatter and separate pinned-memory budget as one-to-one Story", () => {
  const memory = buildGroupMemoryContext("shared", [
    { batch_number: 1, summary: "甲".repeat(6_000), important: false },
    { batch_number: 2, summary: "乙".repeat(4_000), important: true },
  ]);
  const values = buildPromptVariableValues({
    sessionData: { summary: memory.summary, memories: memory.importantMemories },
  });
  assertEquals(values.SUMMARY.includes("甲".repeat(6_000)), true);
  assertEquals(values.SUMMARY.includes("乙".repeat(4_000)), true);
  assertEquals(values.MEMORY.includes("乙".repeat(3_000)), true);
  assertEquals(values.MEMORY.length <= 3_000, true);
});
