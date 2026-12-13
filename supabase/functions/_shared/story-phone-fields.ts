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
export type StoryPhoneFieldConfig = { id: string; prompt: string };

/** Stable IDs travel with authored rows; legacy string rows get deterministic migration IDs. */
export function buildStoryPhoneFieldConfigs(value: unknown): StoryPhoneFieldConfig[] {
  const source = Array.isArray(value) ? value : [];
  const configured = source.slice(0, MAX_STORY_PHONE_FIELDS).flatMap((item, index) => {
    let id = "";
    let raw = "";
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const row = item as Record<string, unknown>;
      id = String(row.id ?? row.field_id ?? "").trim();
      const title = String(row.display ?? row.name ?? "").trim().slice(0, 80);
      const instruction = String(row.instruction ?? row.prompt ?? "").trim().slice(0, 350);
      raw = title ? (instruction ? title + " | " + instruction : title) : "";
    } else if (typeof item === "string") {
      raw = item.trim();
    }
    if (!raw) return [];
    const separator = raw.indexOf("|");
    const title = (separator >= 0 ? raw.slice(0, separator) : raw).trim().slice(0, 80);
    const instruction = separator >= 0 ? raw.slice(separator + 1).trim().slice(0, 350) : "";
    if (!title) return [];
    if (!id) {
      let hash = 2166136261;
      for (let i = 0; i < raw.length; i += 1) hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619);
      id = "legacy-" + index + "-" + (hash >>> 0).toString(16);
    }
    return [{ id: id.slice(0, 120), prompt: instruction ? title + " | " + instruction : title }];
  });
  return configured.length ? configured : STORY_PHONE_FIELD_TITLES.map((prompt, index) => ({ id: "default-" + index, prompt }));
}

/** Backward-compatible prompt-only view used by existing prompt builders. */
export function buildStoryPhonePrompts(value: unknown): string[] {
  return buildStoryPhoneFieldConfigs(value).map((field) => field.prompt);
}


export type StoryPhoneStateSnapshot = { field_index: number; field_id?: string; title: string; body: string };

export type StoryPhoneContinuityContextOptions = {
  storyTime?: string;
  storyLocation?: string;
  fields: StoryPhoneFieldConfig[];
  states: StoryPhoneStateSnapshot[];
  characterName: string;
  playerName: string;
};

/**
 * Builds the authoritative phone snapshot supplied to every Story generation.
 * It carries the previous committed phone value together with the same
 * fictional date/time used by the narrative, plus each author's exact field
 * instruction. It deliberately excludes private character notes.
 */
export function buildStoryPhoneContinuityContext(options: StoryPhoneContinuityContextOptions): string {
  const characterName = options.characterName || "角色";
  const playerName = options.playerName || "玩家";
  const fields = (options.fields || []).slice(0, MAX_STORY_PHONE_FIELDS).map((field, index) => {
    const title = resolveStoryPhoneFieldTitle(field.prompt, characterName, playerName);
    const state = (options.states || []).find((item) =>
      Boolean(item.field_id && item.field_id === field.id)
    ) ?? (options.states || []).find((item) =>
      item.field_index === index &&
      normalizeStoryPhoneTitle(item.title) === normalizeStoryPhoneTitle(title)
    );
    const separator = field.prompt.indexOf("|");
    const authorInstruction = separator >= 0 ? field.prompt.slice(separator + 1).trim() : "";
    return {
      field_id: field.id,
      field_index: index,
      title,
      author_instruction: authorInstruction,
      previous_turn_value: state?.body || null,
    };
  });
  return JSON.stringify({
    source: "previous_committed_story_phone_state",
    game_datetime: options.storyTime || null,
    game_location: options.storyLocation || null,
    fields,
  });
}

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
  fieldIds: string[] = [],
): StoryPhoneStateSnapshot[] {
  const source = Array.isArray(states) ? states : [];
  const configuredTitles = prompts.map((prompt) =>
    normalizeStoryPhoneTitle(resolveStoryPhoneFieldTitle(prompt, characterName, playerName))
  );
  const usedIndexes = new Set<number>();
  return source.flatMap((state) => {
    const savedTitle = normalizeStoryPhoneTitle(state?.title);
    const idIndex = state?.field_id
      ? fieldIds.findIndex((id, index) => id === state.field_id && !usedIndexes.has(index))
      : -1;
    const matchingTitleIndex = configuredTitles.findIndex((title, index) =>
      title && title === savedTitle && !usedIndexes.has(index)
    );
    const explicitIndex = Number.isInteger(state?.field_index) && state.field_index >= 0
      && state.field_index < configuredTitles.length ? state.field_index : null;
    // A persisted stable ID is authoritative. If it no longer exists in the
    // current author config, never attach its old state to a same-title/index field.
    const hasAuthorStableId = Boolean(state?.field_id && !state.field_id.startsWith("legacy-"));
    const matchingIndex = hasAuthorStableId ? idIndex
      : matchingTitleIndex >= 0 ? matchingTitleIndex
      : explicitIndex !== null && configuredTitles[explicitIndex] === savedTitle && !usedIndexes.has(explicitIndex)
        ? explicitIndex : -1;
    if (matchingIndex < 0 || usedIndexes.has(matchingIndex) || !state?.body) return [];
    usedIndexes.add(matchingIndex);
    return [{
      field_index: matchingIndex,
      ...(fieldIds[matchingIndex] ? { field_id: fieldIds[matchingIndex] } : {}),
      title: resolveStoryPhoneFieldTitle(prompts[matchingIndex], characterName, playerName),
      body: String(state.body).slice(0, 600),
    }];
  }).sort((left, right) => left.field_index - right.field_index);
}
