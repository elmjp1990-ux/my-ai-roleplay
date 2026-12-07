import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildStoryPhoneFieldConfigs, buildStoryPhonePrompts, filterStoryPhoneStatesToConfiguredPrompts, STORY_PHONE_FIELD_TITLES } from "./story-phone-fields.ts";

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


Deno.test("saved phone values follow their configured title after reorder and never follow index alone", () => {
  const states = [
    { field_index: 0, title: "今日穿搭", body: "深色襯衫" },
    { field_index: 1, title: "工作進度", body: "完成報告" },
  ];
  const reordered = filterStoryPhoneStatesToConfiguredPrompts(
    states, ["工作進度|只列未完成工作", "今日穿搭|依場景更新"], "角色", "玩家",
  );
  assertEquals(reordered, [
    { field_index: 0, title: "工作進度", body: "完成報告" },
    { field_index: 1, title: "今日穿搭", body: "深色襯衫" },
  ]);
});

Deno.test("renamed or repurposed phone fields do not inherit a stale value by array index", () => {
  const states = [{ field_index: 0, title: "今日穿搭", body: "深色襯衫" }];
  assertEquals(filterStoryPhoneStatesToConfiguredPrompts(
    states, ["工作進度|只列未完成工作"], "角色", "玩家",
  ), []);
});


Deno.test("Story Phone accepts structured author rows while preserving title and generation instruction", () => {
  assertEquals(buildStoryPhonePrompts([
    { id: "field-a", display: "今日穿搭", instruction: "依照最新場景更新" },
    { id: "field-b", display: "工作進度", instruction: "只列未完成工作" },
  ]), [
    "今日穿搭 | 依照最新場景更新",
    "工作進度 | 只列未完成工作",
  ]);
});


Deno.test("structured phone rows keep their stable field ids through prompt normalization", () => {
  assertEquals(buildStoryPhoneFieldConfigs([
    { id: "stable-outfit", display: "穿搭", instruction: "依照場景更新" },
    { id: "stable-work", display: "工作", instruction: "只列未完成" },
  ]), [
    { id: "stable-outfit", prompt: "穿搭 | 依照場景更新" },
    { id: "stable-work", prompt: "工作 | 只列未完成" },
  ]);
});


Deno.test("a stale stable field id never falls back to a matching title or index", () => {
  const states = [{
    field_index: 0,
    field_id: "deleted-field-id",
    title: "今日穿搭",
    body: "舊欄位內容不可移植",
  }];
  assertEquals(filterStoryPhoneStatesToConfiguredPrompts(
    states,
    ["今日穿搭|新欄位的新指示"],
    "角色",
    "玩家",
    ["replacement-field-id"],
  ), []);
});
