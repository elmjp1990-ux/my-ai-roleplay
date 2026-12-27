import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  decideProactiveMessage,
  getProactiveMinimumIntervalHours,
  type ProactiveChatStatus,
} from "./proactive-messaging-policy.ts";

const eligible: ProactiveChatStatus = {
  exists: true,
  deleted: false,
  archived: false,
  unreadProactiveCount: 0,
  hasReadProactiveWithoutPlayerReply: false,
  playerCurrentlyActive: false,
  cooldownElapsed: true,
  affinity: 50,
  personalityTags: [],
};

Deno.test("affinity determines base contact interval", () => {
  assertEquals(getProactiveMinimumIntervalHours(0), 72);
  assertEquals(getProactiveMinimumIntervalHours(20), 48);
  assertEquals(getProactiveMinimumIntervalHours(40), 36);
  assertEquals(getProactiveMinimumIntervalHours(60), 24);
  assertEquals(getProactiveMinimumIntervalHours(80), 18);
  assertEquals(getProactiveMinimumIntervalHours(100), 12);
});

Deno.test("personality adjusts frequency with safe bounds and neutral unknown fallback", () => {
  assertEquals(getProactiveMinimumIntervalHours(80, ["outgoing"]), 12);
  assertEquals(getProactiveMinimumIntervalHours(80, ["slow_warm"]), 30);
  assertEquals(getProactiveMinimumIntervalHours(80, ["unknown"]), 18);
  assertEquals(getProactiveMinimumIntervalHours(100, ["clingy"]), 7);
});

Deno.test("unread proactive messages cap blocks at two, not normal AI replies", () => {
  assertEquals(decideProactiveMessage({ ...eligible, unreadProactiveCount: 1 }).allowed, true);
  assertEquals(decideProactiveMessage({ ...eligible, unreadProactiveCount: 2 }), {
    allowed: false,
    reason: "unread_limit",
  });
  assertEquals(decideProactiveMessage({ ...eligible, unreadProactiveCount: 99 }).reason, "unread_limit");
});

Deno.test("read without player reply pauses until player sends a new message", () => {
  assertEquals(decideProactiveMessage({ ...eligible, hasReadProactiveWithoutPlayerReply: true }).reason, "read_no_reply");
  assertEquals(decideProactiveMessage({ ...eligible, hasReadProactiveWithoutPlayerReply: false }).allowed, true);
});

Deno.test("deleted and archived chats are excluded before other checks", () => {
  assertEquals(decideProactiveMessage({ ...eligible, deleted: true }).reason, "deleted");
  assertEquals(decideProactiveMessage({ ...eligible, archived: true }).reason, "archived");
  assertEquals(decideProactiveMessage({ ...eligible, exists: false }).reason, "missing_chat");
});

Deno.test("active player and cooldown prevent proactive send", () => {
  assertEquals(decideProactiveMessage({ ...eligible, playerCurrentlyActive: true }).reason, "player_active");
  assertEquals(decideProactiveMessage({ ...eligible, cooldownElapsed: false }).reason, "cooldown");
});

Deno.test("eligible decision exposes affinity/personality-based interval", () => {
  assertEquals(decideProactiveMessage({ ...eligible, affinity: 80, personalityTags: ["outgoing"] }), {
    allowed: true,
    reason: "eligible",
    minimumIntervalHours: 12,
  });
});
