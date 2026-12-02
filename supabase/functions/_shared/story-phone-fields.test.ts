import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildStoryPhonePrompts, STORY_PHONE_FIELD_TITLES } from "./story-phone-fields.ts";

Deno.test("Story Phone always exposes the five canonical status fields in fixed order", () => {
  assertEquals(buildStoryPhonePrompts([]), [...STORY_PHONE_FIELD_TITLES]);
  assertEquals(buildStoryPhonePrompts([
    "舊欄位 A|第一欄指示",
    "舊欄位 B|第二欄指示",
    "舊欄位 C|第三欄指示",
    "舊欄位 D|第四欄指示",
    "舊欄位 E|第五欄指示",
    "多餘第六欄|不應使用",
  ]), [
    "💭 {CHAR}目前的想法 | 第一欄指示",
    "📨 最近收到的訊息 | 第二欄指示",
    "👔 {CHAR}衣著/姿勢 | 第三欄指示",
    "👗 {USER}衣著/姿勢 | 第四欄指示",
    "🗒️ {CHAR}代辦事項 | 第五欄指示",
  ]);
});
