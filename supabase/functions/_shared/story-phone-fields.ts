export const STORY_PHONE_FIELD_TITLES = [
  "💭 {CHAR}目前的想法",
  "📨 最近收到的訊息",
  "👔 {CHAR}衣著/姿勢",
  "👗 {USER}衣著/姿勢",
  "🗒️ {CHAR}代辦事項",
] as const;

/**
 * Story Phone is a fixed five-field status panel. Keep author-authored
 * instructions after "|" while normalizing display titles and field order.
 */
export function buildStoryPhonePrompts(value: unknown): string[] {
  const source = Array.isArray(value) ? value : [];
  return STORY_PHONE_FIELD_TITLES.map((title, index) => {
    const raw = typeof source[index] === "string" ? source[index] as string : "";
    const separator = raw.indexOf("|");
    const instruction = separator >= 0 ? raw.slice(separator + 1).trim().slice(0, 150) : "";
    return instruction ? title + " | " + instruction : title;
  });
}
