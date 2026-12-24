import { buildMemoryContext, type MemorySummaryRow } from "./memory-context.ts";

export type GroupMemorySummaryRow = MemorySummaryRow;

export const GROUP_MEMORY_SUMMARY_INTERVAL = 5;

// Group summaries are only visible in shared-scene mode. The memory assembly,
// ordering, 10,000-character budget and important-memory promotion all live in
// the same engine used by one-to-one Story.
export function buildGroupMemoryContext(
  sceneMode: string,
  rows: readonly GroupMemorySummaryRow[],
): ReturnType<typeof buildMemoryContext> {
  if (sceneMode !== "shared") return { summary: "", importantMemories: [], storyTimeline: null };
  return buildMemoryContext(rows, { promoteUserEdited: true });
}

const summaryText = (row: GroupMemorySummaryRow | null | undefined): string =>
  typeof row?.summary === "string" ? row.summary.trim() : "";

const batchNumber = (row: GroupMemorySummaryRow): number => Number(row.batch_number);

export function isCurrentGroupMemorySummary(
  latestSummary: GroupMemorySummaryRow | null,
  completedTurnCount: number,
): boolean {
  const batch = latestSummary ? batchNumber(latestSummary) : Number.NaN;
  return Boolean(summaryText(latestSummary)) &&
    Number.isInteger(batch) &&
    batch > 0 &&
    Number.isFinite(completedTurnCount) &&
    Math.floor(completedTurnCount / GROUP_MEMORY_SUMMARY_INTERVAL) === batch;
}

export function getGroupHistoryLimit(
  sceneMode: string,
  hasCurrentSummary: boolean,
  lookupFailed: boolean,
): number {
  // Five group turns can contain up to twenty messages (one player message
  // plus up to three character speeches per turn). Keep a small safety margin.
  return sceneMode === "shared" && hasCurrentSummary && !lookupFailed ? 24 : 40;
}
