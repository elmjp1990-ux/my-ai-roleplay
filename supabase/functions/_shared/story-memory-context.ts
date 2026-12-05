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

  // Keep chronological order for narrative continuity. If the retained history
  // ever exceeds the prompt budget, trim from the oldest end, not the newest.
  const summaryRows = retained.map((row) => `【第${row.batch}批記憶】${row.summary}`);
  while (summaryRows.length > 1 && summaryRows.join("\n").length > 6000) summaryRows.shift();
  const joinedSummary = summaryRows.join("\n");
  const summary = joinedSummary.length > 6000 ? joinedSummary.slice(-6000) : joinedSummary;

  const importantMemories = retained
    .filter((row) => row.important)
    .map((row) => ({ text: row.summary, important: true as const, at: row.at }));

  return { summary, importantMemories };
}
