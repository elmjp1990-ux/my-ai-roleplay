import { buildMemoryContext, type MemorySummaryRow, type ImportantMemory } from "./memory-context.ts";

export type StoryMemoryRow = MemorySummaryRow;
export type StoryImportantMemory = ImportantMemory;

// Compatibility adapter: single Story and group Story now share one memory engine.
export function buildStoryMemoryContext(rows: StoryMemoryRow[]) {
  return buildMemoryContext(rows);
}
