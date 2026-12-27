/** Pure, low-cost policy helpers for proactive character messaging.
 * No database access and no AI calls: callers must revalidate state atomically
 * at the message-write boundary.
 */
export type ProactiveChatStatus = {
  exists: boolean;
  deleted: boolean;
  archived: boolean;
  unreadProactiveCount: number;
  hasReadProactiveWithoutPlayerReply: boolean;
  playerCurrentlyActive: boolean;
  cooldownElapsed: boolean;
  affinity: number;
  personalityTags: string[];
};

export type ProactiveDecision =
  | { allowed: true; reason: "eligible"; minimumIntervalHours: number }
  | { allowed: false; reason: "missing_chat" | "deleted" | "archived" | "unread_limit" | "read_no_reply" | "player_active" | "cooldown" };

const AFFINITY_INTERVALS: Array<{ min: number; hours: number }> = [
  { min: 100, hours: 12 },
  { min: 80, hours: 18 },
  { min: 60, hours: 24 },
  { min: 40, hours: 36 },
  { min: 20, hours: 48 },
  { min: 0, hours: 72 },
];

const PERSONALITY_MULTIPLIERS: Record<string, number> = {
  outgoing: 1.5,
  warm: 1.5,
  clingy: 1.8,
  dependent: 1.8,
  tsundere: 1,
  slow_warm: 0.6,
  introverted: 0.6,
  cool: 0.5,
  independent: 0.5,
  romantic: 1.2,
  sentimental: 1.2,
};

export function getProactiveMinimumIntervalHours(
  affinity: number,
  personalityTags: string[] = [],
): number {
  const normalizedAffinity = Math.max(0, Math.min(100, Math.trunc(Number.isFinite(affinity) ? affinity : 0)));
  const base = AFFINITY_INTERVALS.find((row) => normalizedAffinity >= row.min)?.hours ?? 72;
  const known = personalityTags
    .map((tag) => PERSONALITY_MULTIPLIERS[tag.trim().toLowerCase()])
    .filter((value): value is number => typeof value === "number");
  // Neutral fallback for missing or unknown traits. Multiple traits are
  // averaged, preventing stacked tags from producing runaway message volume.
  const multiplier = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 1;
  return Math.max(6, Math.min(168, Math.round(base / multiplier)));
}

export function decideProactiveMessage(status: ProactiveChatStatus): ProactiveDecision {
  if (!status.exists) return { allowed: false, reason: "missing_chat" };
  if (status.deleted) return { allowed: false, reason: "deleted" };
  if (status.archived) return { allowed: false, reason: "archived" };
  // Count only unread messages marked as character-initiated. Normal AI replies
  // are not part of this cap. Recheck under lock immediately before insert.
  if (status.unreadProactiveCount >= 2) return { allowed: false, reason: "unread_limit" };
  if (status.hasReadProactiveWithoutPlayerReply) return { allowed: false, reason: "read_no_reply" };
  if (status.playerCurrentlyActive) return { allowed: false, reason: "player_active" };
  if (!status.cooldownElapsed) return { allowed: false, reason: "cooldown" };
  return {
    allowed: true,
    reason: "eligible",
    minimumIntervalHours: getProactiveMinimumIntervalHours(status.affinity, status.personalityTags),
  };
}
