import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildStoryPhonePrompts, STORY_PHONE_FIELD_TITLES } from "./story-phone-fields.ts";

Deno.test("Story Phone preserves up to eight author-defined titles and instructions in order", () => {
  assertEquals(buildStoryPhonePrompts([]), [...STORY_PHONE_FIELD_TITLES]);
  assertEquals(buildStoryPhonePrompts([
    "自訂想法|整理角色當下真正的想法",
    "今日穿搭|依最新場景更新服裝",
    "工作進度|只列出尚未完成的工作",
    "與玩家的約定|延續雙方明確說過的約定",
    "最新訊息|只記錄角色實際收到的訊息",
    "行程安排|依角色作息整理",
    "隨身物品|只列出目前帶在身上的物品",
    "特殊狀態|記錄當前重要狀態",
    "第九欄|不可超過上限",
  ]), [
    "自訂想法 | 整理角色當下真正的想法",
    "今日穿搭 | 依最新場景更新服裝",
    "工作進度 | 只列出尚未完成的工作",
    "與玩家的約定 | 延續雙方明確說過的約定",
    "最新訊息 | 只記錄角色實際收到的訊息",
    "行程安排 | 依角色作息整理",
    "隨身物品 | 只列出目前帶在身上的物品",
    "特殊狀態 | 記錄當前重要狀態",
  ]);
});
