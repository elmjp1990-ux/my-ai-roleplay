export type MemorySummaryRow = {
  batch_number?: unknown;
  summary?: unknown;
  story_timeline?: unknown;
  important?: unknown;
  user_edited?: unknown;
  processed_at?: unknown;
  created_at?: unknown;
};

export type ImportantMemory = {
  text: string;
  important: true;
  at: number;
};

const MEMORY_CONTEXT_LIMIT = 10_000;
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

export function buildMemoryContext(
  rows: readonly MemorySummaryRow[],
  options: { promoteUserEdited?: boolean } = {},
): {
  summary: string;
  importantMemories: ImportantMemory[];
  storyTimeline: Record<string, unknown> | null;
} {
  const retained = (Array.isArray(rows) ? rows : [])
    .map((row, index) => ({
      batch: Number(row.batch_number) || index + 1,
      summary: text(row.summary),
      important: row.important === true || (options.promoteUserEdited === true && row.user_edited === true),
      at: Date.parse(text(row.processed_at) || text(row.created_at)) || Number(row.batch_number) || index + 1,
    }))
    .filter((row) => row.summary)
    .sort((left, right) => left.batch - right.batch);

  // Both Story modes share the same 10,000-character summary budget.
  // Batch labels do not consume the budget; only oldest whole batches are
  // removed when necessary, while a single oversized batch keeps its tail.
  let summaryCharacters = retained.reduce((total, row) => total + row.summary.length, 0);
  while (retained.length > 1 && summaryCharacters > MEMORY_CONTEXT_LIMIT) {
    summaryCharacters -= retained[0].summary.length;
    retained.shift();
  }
  if (retained.length === 1 && retained[0].summary.length > MEMORY_CONTEXT_LIMIT) {
    retained[0].summary = retained[0].summary.slice(-MEMORY_CONTEXT_LIMIT);
  }

  const latestTimelineRow = [...rows].reverse().find((row) =>
    row && row.story_timeline && typeof row.story_timeline === "object" && !Array.isArray(row.story_timeline)
  );
  return {
    summary: retained.map((row) => `【第${row.batch}批記憶】${row.summary}`).join("\n"),
    storyTimeline: latestTimelineRow ? latestTimelineRow.story_timeline as Record<string, unknown> : null,
    importantMemories: retained
      .filter((row) => row.important)
      .map((row) => ({ text: row.summary, important: true as const, at: row.at })),
  };
}
