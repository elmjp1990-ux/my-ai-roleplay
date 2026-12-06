export const STORY_PHONE_FIELD_TITLES = [
  "💭 {CHAR}目前的想法",
  "📨 最近收到的訊息",
  "👔 {CHAR}衣著/姿勢",
  "👗 {USER}衣著/姿勢",
  "🗒️ {CHAR}代辦事項",
] as const;

const MAX_STORY_PHONE_FIELDS = 8;

/**
 * Story Phone rows are authored by the character creator (up to eight).
 * Keep each author's title and generation instruction; defaults are used
 * only when the character has not configured any rows.
 */
export function buildStoryPhonePrompts(value: unknown): string[] {
  const source = Array.isArray(value) ? value : [];
  const configured = source.slice(0, MAX_STORY_PHONE_FIELDS)
    .map((item) => {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const row = item as Record<string, unknown>;
        const title = String(row.display ?? row.name ?? "").trim().slice(0, 80);
        const instruction = String(row.instruction ?? row.prompt ?? "").trim().slice(0, 350);
        return title ? (instruction ? title + " | " + instruction : title) : "";
      }
      return typeof item === "string" ? item.trim() : "";
    })
    .filter(Boolean)
    .map((raw) => {
      const separator = raw.indexOf("|");
      const title = (separator >= 0 ? raw.slice(0, separator) : raw).trim().slice(0, 80);
      const instruction = separator >= 0 ? raw.slice(separator + 1).trim().slice(0, 350) : "";
      return title ? (instruction ? title + " | " + instruction : title) : "";
    })
    .filter(Boolean);
  return configured.length ? configured : [...STORY_PHONE_FIELD_TITLES];
}


export type StoryPhoneStateSnapshot = { field_index: number; title: string; body: string };

const normalizeStoryPhoneTitle = (value: unknown): string =>
  (typeof value === "string" ? value : "").normalize("NFKC").replace(/\s+/gu, "").toLocaleLowerCase();

/** Resolve author placeholders exactly as the Story parser does before matching saved state. */
export function resolveStoryPhoneFieldTitle(prompt: string, characterName: string, playerName: string): string {
  return (prompt.split("|", 1)[0] || "").trim()
    .replace(/\{CHAR\}/g, characterName)
    .replace(/\{USER\}/g, playerName)
    .slice(0, 80);
}

/**
 * Match saved state by the configured field's canonical display identity.
 * Array position is only a tie-breaker after title validation; it is never an
 * identity. A reorder therefore follows the same field, while a renamed or
 * repurposed field cannot inherit unrelated content from its old position.
 */
export function filterStoryPhoneStatesToConfiguredPrompts(
  states: StoryPhoneStateSnapshot[],
  prompts: string[],
  characterName: string,
  playerName: string,
): StoryPhoneStateSnapshot[] {
  const source = Array.isArray(states) ? states : [];
  const configuredTitles = prompts.map((prompt) =>
    normalizeStoryPhoneTitle(resolveStoryPhoneFieldTitle(prompt, characterName, playerName))
  );
  const usedIndexes = new Set<number>();
  return source.flatMap((state) => {
    const savedTitle = normalizeStoryPhoneTitle(state?.title);
    const matchingTitleIndex = configuredTitles.findIndex((title, index) =>
      title && title === savedTitle && !usedIndexes.has(index)
    );
    const explicitIndex = Number.isInteger(state?.field_index) && state.field_index >= 0
      && state.field_index < configuredTitles.length ? state.field_index : null;
    // Exact title match wins even after reordering. Index may only resolve
    // duplicate labels when the saved title also matches that indexed field.
    const matchingIndex = matchingTitleIndex >= 0
      ? matchingTitleIndex
      : explicitIndex !== null && configuredTitles[explicitIndex] === savedTitle && !usedIndexes.has(explicitIndex)
        ? explicitIndex
        : -1;
    if (matchingIndex < 0 || usedIndexes.has(matchingIndex) || !state?.body) return [];
    usedIndexes.add(matchingIndex);
    return [{
      field_index: matchingIndex,
      title: resolveStoryPhoneFieldTitle(prompts[matchingIndex], characterName, playerName),
      body: String(state.body).slice(0, 600),
    }];
  });
}
