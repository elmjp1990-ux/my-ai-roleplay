import { assertEquals } from "jsr:@std/assert";
import {
  buildRoleplayResponseGuidelines,
  ensureThreeDistinctRoleplaySuggestions,
  POYOZZ_ROLEPLAY_MAX_COMPLETION_TOKENS,
  POYOZZ_ROLEPLAY_MIN_REPLY_CHARS,
} from "./roleplay-response-guidelines.ts";

Deno.test("single and group prompts require one-shot 320+ character roleplay replies", () => {
  assertEquals(POYOZZ_ROLEPLAY_MIN_REPLY_CHARS, 320);
  assertEquals(POYOZZ_ROLEPLAY_MAX_COMPLETION_TOKENS, 6144);
  for (const mode of ["single", "group"] as const) {
    const prompt = buildRoleplayResponseGuidelines(mode);
    assertEquals(prompt.includes("至少 320 個中文字元"), true);
    assertEquals(prompt.includes("續寫"), false);
    assertEquals(prompt.includes("再次呼叫"), false);
  }
});

Deno.test("suggestions are always three distinct, non-empty choices from the current reply", () => {
  const result = ensureThreeDistinctRoleplaySuggestions(["重複選項", "重複選項", ""], "角色提到明天要去工地確認進度。");
  assertEquals(result.length, 3);
  assertEquals(result.every((item) => item.trim().length >= 30 && item.trim().length <= 90), true);
  assertEquals(new Set(result.map((item) => item.normalize("NFKC").replace(/\\s+/gu, ""))).size, 3);
});
