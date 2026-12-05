export type StoryMemoryRow = {
  batch_number?: unknown;
  summary?: unknown;
  important?: unknown;
  processed_at?: unknown;
  created_at?: unknown;
};

export type StoryImportantMemory = {
  text: string;
  important: true;
  at: number;
};

const STORY_MEMORY_CONTEXT_LIMIT = 10_000;
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

export function buildStoryMemoryContext(rows: StoryMemoryRow[]): {
  summary: string;
  importantMemories: StoryImportantMemory[];
} {
  const retained = (Array.isArray(rows) ? rows : [])
    .map((row, index) => ({
      batch: Number(row.batch_number) || index + 1,
      summary: text(row.summary),
      important: row.important === true,
      at: Date.parse(text(row.processed_at) || text(row.created_at)) || Number(row.batch_number) || index + 1,
    }))
    .filter((row) => row.summary)
    .sort((left, right) => left.batch - right.batch);

  // Include the complete retained history up to the 10,000-character memory
  // budget. Only if the assembled context exceeds that budget do we trim the
  // oldest whole batches first; a single oversized batch keeps its newest tail.
  const summaryRows = retained.map((row) => `【第${row.batch}批記憶】${row.summary}`);
  while (summaryRows.length > 1 && summaryRows.join("\n").length > STORY_MEMORY_CONTEXT_LIMIT) summaryRows.shift();
  const joinedSummary = summaryRows.join("\n");
  const summary = joinedSummary.length > STORY_MEMORY_CONTEXT_LIMIT
    ? joinedSummary.slice(-STORY_MEMORY_CONTEXT_LIMIT)
    : joinedSummary;

  const importantMemories = retained
    .filter((row) => row.important)
    .map((row) => ({ text: row.summary, important: true as const, at: row.at }));

  return { summary, importantMemories };
}
