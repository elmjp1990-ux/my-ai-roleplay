import { assertEquals } from "jsr:@std/assert";
import {
  ensureThreeDistinctRoleplaySuggestions,
  extractRoleplayContinuationText,
  POYOZZ_ROLEPLAY_MIN_REPLY_CHARS,
  shouldContinueShortRoleplayReply,
} from "./roleplay-response-guidelines.ts";

Deno.test("shared roleplay continuation threshold is above 300 characters", () => {
  assertEquals(POYOZZ_ROLEPLAY_MIN_REPLY_CHARS, 320);
  assertEquals(shouldContinueShortRoleplayReply("短回覆", "一般聊天"), true);
  assertEquals(shouldContinueShortRoleplayReply("長回覆".repeat(110), "一般聊天"), false);
  assertEquals(shouldContinueShortRoleplayReply("短回覆", "請簡短回答"), false);
});

Deno.test("continuation extraction supports plain text and JSON-wrapped provider responses", () => {
  assertEquals(extractRoleplayContinuationText("自然續寫正文"), "自然續寫正文");
  assertEquals(extractRoleplayContinuationText('{"continuation":"JSON 續寫"}'), "JSON 續寫");
  assertEquals(extractRoleplayContinuationText("```text\n續寫文字\n```"), "續寫文字");
});


Deno.test("suggestions are always three distinct, non-empty choices from the current reply", () => {
  const result = ensureThreeDistinctRoleplaySuggestions(["重複選項", "重複選項", ""], "角色提到明天要去工地確認進度。");
  assertEquals(result.length, 3);
  assertEquals(result.every((item) => item.trim().length >= 30 && item.trim().length <= 90), true);
  assertEquals(new Set(result.map((item) => item.normalize("NFKC").replace(/\s+/gu, ""))).size, 3);
});
