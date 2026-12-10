import { assertEquals } from "jsr:@std/assert";
import {
  buildRoleplayResponseGuidelines,
  resolveRoleplaySuggestions,
  findLatestValidRoleplaySuggestions,
  POYOZZ_ROLEPLAY_MIN_REPLY_CHARS,
  countRoleplayChineseCharacters,
  POYOZZ_PLAYER_AGENCY_BOUNDARY,
} from "./roleplay-response-guidelines.ts";

Deno.test("single and group prompts require one-shot 800+ character roleplay replies", () => {
  assertEquals(POYOZZ_ROLEPLAY_MIN_REPLY_CHARS, 800);
  for (const mode of ["single", "group"] as const) {
    const prompt = buildRoleplayResponseGuidelines(mode);
    assertEquals(prompt.includes("至少 800 個中文字元"), true);
    assertEquals(prompt.includes("只產生兩則有效建議，系統只補一則"), true);
    assertEquals(prompt.includes("續寫"), false);
    assertEquals(prompt.includes("再次呼叫"), false);
  }
});


Deno.test("shared player-agency boundary is explicit and final-priority", () => {
  assertEquals(POYOZZ_PLAYER_AGENCY_BOUNDARY.includes("最終優先規則"), true);
  assertEquals(POYOZZ_PLAYER_AGENCY_BOUNDARY.includes("suggested_replies 欄位"), true);
  assertEquals(POYOZZ_PLAYER_AGENCY_BOUNDARY.includes("玩家本輪明確寫出的內容只代表已經發生的事實"), true);
  assertEquals(POYOZZ_PLAYER_AGENCY_BOUNDARY.includes("若角色主動觸碰玩家"), true);
});

Deno.test("reply length diagnostics count only Han characters in the main reply", () => {
  assertEquals(countRoleplayChineseCharacters("江辰遠：你好，今天一起吃飯嗎？"), 12);
  assertEquals(countRoleplayChineseCharacters("Hello 123 ! 😀"), 0);
});

Deno.test("latest valid prior AI suggestion set skips newer malformed history entries", () => {
  const latestValid = [
    "我想先知道你今天是不是遇到什麼麻煩，再決定要不要陪你一起去現場看看。",
    "我先把手邊工作安排好，晚點再和你確認明天出發的時間與交通方式。",
    "我有點在意你剛才說的狀況，想先聽你說明白，再一起想接下來怎麼處理。",
  ];
  assertEquals(findLatestValidRoleplaySuggestions([["只剩一則"], latestValid, []]), latestValid);
  assertEquals(findLatestValidRoleplaySuggestions([["不完整"], []]), []);
});

Deno.test("fresh suggestions win; missing slots are filled one-by-one from previous AI suggestions", () => {
  const fresh = [
    "我想先問清楚你剛才提到的工作安排，再決定是否一起過去看看現場。",
    "我把手邊的事情先收好，直接陪你去確認工地目前的進度與狀況，也順便確認明天的安排。",
    "我先不急著答應，想知道你今天是不是還有其他重要的事情要處理。",
  ];
  const previous = [
    "我想先知道你今天是不是遇到什麼麻煩，再決定要不要陪你一起去現場看看。",
    "我先把手邊工作安排好，晚點再和你確認明天出發的時間與交通方式。",
    "我有點在意你剛才說的狀況，想先聽你說明白，再一起想接下來怎麼處理。",
  ];
  assertEquals(resolveRoleplaySuggestions(fresh, previous), { suggestions: fresh, source: "current" });
  assertEquals(resolveRoleplaySuggestions(["短句"], previous), { suggestions: previous, source: "previous" });
  assertEquals(resolveRoleplaySuggestions(fresh.slice(0, 2), previous), { suggestions: [fresh[0], fresh[1], previous[0]], source: "mixed" });
  assertEquals(resolveRoleplaySuggestions(fresh.slice(0, 1), previous), { suggestions: [fresh[0], previous[0], previous[1]], source: "mixed" });
  assertEquals(resolveRoleplaySuggestions([], previous), { suggestions: previous, source: "previous" });
  assertEquals(resolveRoleplaySuggestions(fresh, fresh), { suggestions: fresh, source: "previous" });
  assertEquals(resolveRoleplaySuggestions([...fresh].reverse(), fresh).source, "previous");
  assertEquals(resolveRoleplaySuggestions([], []), { suggestions: [], source: "missing" });
});
