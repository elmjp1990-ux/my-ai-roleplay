import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveStoryCharacterSource } from "./story-character-source.ts";

const snapshot = {
  id: "character-1",
  authorId: "author-1",
  name: "建立聊天時的舊名稱",
  phoneSettings: { noticePrompts: ["舊通知"] },
};

Deno.test("author always uses latest live data while public", () => {
  const result = resolveStoryCharacterSource({
    id: "character-1", author_id: "author-1", visibility: "public", deleted_at: null,
    name: "最新名稱", phone_settings: { noticePrompts: ["最新通知"] },
  }, snapshot, "author-1");
  assertEquals(result.isAuthor, true);
  assertEquals(result.usingSnapshot, false);
  assertEquals(result.character.name, "最新名稱");
});

Deno.test("author session is frozen to its existing snapshot after making a character private", () => {
  const result = resolveStoryCharacterSource({
    id: "character-1", author_id: "author-1", visibility: "private", deleted_at: null,
    name: "私密後最新名稱", phone_settings: { noticePrompts: ["私密後最新通知"] },
  }, snapshot, "author-1");
  assertEquals(result.isAuthor, true);
  assertEquals(result.usingSnapshot, true);
  assertEquals(result.character.phoneSettings, { noticePrompts: ["舊通知"] });
});

Deno.test("author session is frozen to its existing snapshot after soft deletion", () => {
  const result = resolveStoryCharacterSource({
    id: "character-1", author_id: "author-1", visibility: "private", deleted_at: "2026-12-02T00:00:00Z",
    name: "刪除後作者仍可用的最新資料",
  }, snapshot, "author-1");
  assertEquals(result.isAuthor, true);
  assertEquals(result.usingSnapshot, true);
  assertEquals(result.character.name, "建立聊天時的舊名稱");
});

Deno.test("non-author uses live data while the character is public", () => {
  const result = resolveStoryCharacterSource({
    id: "character-1", author_id: "author-1", visibility: "public", deleted_at: null,
    name: "目前公開名稱",
  }, snapshot, "player-1");
  assertEquals(result.isAuthor, false);
  assertEquals(result.usingSnapshot, false);
  assertEquals(result.character.name, "目前公開名稱");
});

Deno.test("non-author is frozen to their existing snapshot after the character becomes private", () => {
  const result = resolveStoryCharacterSource({
    id: "character-1", author_id: "author-1", visibility: "private", deleted_at: null,
    name: "不可提供給非作者的私密新內容",
    phone_settings: { noticePrompts: ["私密新通知"] },
  }, snapshot, "player-1");
  assertEquals(result.isAuthor, false);
  assertEquals(result.usingSnapshot, true);
  assertEquals(result.character.name, "建立聊天時的舊名稱");
  assertEquals(result.character.phoneSettings, { noticePrompts: ["舊通知"] });
});

Deno.test("non-author is frozen to their existing snapshot after the character is deleted", () => {
  const result = resolveStoryCharacterSource({
    id: "character-1", author_id: "author-1", visibility: "private", deleted_at: "2026-12-02T00:00:00Z",
    name: "刪除後不可提供的資料",
  }, snapshot, "player-1");
  assertEquals(result.usingSnapshot, true);
  assertEquals(result.character.name, "建立聊天時的舊名稱");
});

Deno.test("missing live row falls back to the existing session snapshot", () => {
  const result = resolveStoryCharacterSource(null, snapshot, "player-1");
  assertEquals(result.usingSnapshot, true);
  assertEquals(result.character, snapshot);
});

Deno.test("a detached character row never grants author live-data access from stale snapshot attribution", () => {
  const result = resolveStoryCharacterSource({
    id: "character-1", author_id: null, visibility: "private", deleted_at: "2026-12-02T00:00:00Z",
    name: "detached row",
  }, snapshot, "author-1");
  assertEquals(result.isAuthor, false);
  assertEquals(result.usingSnapshot, true);
  assertEquals(result.character.name, "建立聊天時的舊名稱");
});
