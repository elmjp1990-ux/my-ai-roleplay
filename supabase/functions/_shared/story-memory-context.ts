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

  // The 10,000-character budget applies to actual summary text, not batch labels.
  // Preserve all summary characters when they fit; only trim oldest whole batches
  // when combined text exceeds the budget. A single oversized batch keeps its tail.
  let summaryCharacters = retained.reduce((total, row) => total + row.summary.length, 0);
  while (retained.length > 1 && summaryCharacters > STORY_MEMORY_CONTEXT_LIMIT) {
    summaryCharacters -= retained[0].summary.length;
    retained.shift();
  }
  if (retained.length === 1 && retained[0].summary.length > STORY_MEMORY_CONTEXT_LIMIT) {
    retained[0].summary = retained[0].summary.slice(-STORY_MEMORY_CONTEXT_LIMIT);
  }

  const summary = retained.map((row) => `【第${row.batch}批記憶】${row.summary}`).join("\n");
  const importantMemories = retained
    .filter((row) => row.important)
    .map((row) => ({ text: row.summary, important: true as const, at: row.at }));
  return { summary, importantMemories };
}
