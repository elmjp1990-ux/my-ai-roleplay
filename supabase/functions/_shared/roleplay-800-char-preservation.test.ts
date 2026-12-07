import { assertEquals } from "jsr:@std/assert";
import { parseStoryTurnEnvelope } from "./story-turn-envelope.ts";
import { parseGroupTurnEnvelopeDetailed } from "./group-turn-envelope.ts";
import { buildRoleplayResponseGuidelines, POYOZZ_ROLEPLAY_MIN_REPLY_CHARS } from "./roleplay-response-guidelines.ts";
import { STORY_TURN_RESPONSE_FORMAT, GROUP_TURN_RESPONSE_FORMAT } from "./roleplay-output-schemas.ts";

const han = "江辰遠沿著車窗外的山路緩緩前行，確認路況後才轉頭看向她，語氣沉穩地說明接下來的安排。";
const makeReply = (target: number) => {
  let value = "";
  while (Array.from(value).length < target) value += han;
  return Array.from(value).slice(0, target).join("");
};
const speaker = [{ id: "character-1", name: "江辰遠" }];

Deno.test("01 Story parser preserves exactly 800 Han characters", () => {
  const reply = makeReply(800);
  const parsed = parseStoryTurnEnvelope(JSON.stringify({ reply }));
  assertEquals(Array.from(parsed.reply).length, 800);
  assertEquals(parsed.reply, reply);
});

Deno.test("02 Story parser preserves 801 Han characters without trimming", () => {
  const reply = makeReply(801);
  const parsed = parseStoryTurnEnvelope(JSON.stringify({ reply }));
  assertEquals(parsed.reply, reply);
});

Deno.test("03 Story parser preserves the 1,000-character target", () => {
  const reply = makeReply(1000);
  const parsed = parseStoryTurnEnvelope(JSON.stringify({ reply }));
  assertEquals(parsed.reply, reply);
});

Deno.test("04 Story parser preserves 1,100 characters and does not apply a target-length ceiling", () => {
  const reply = makeReply(1100);
  const parsed = parseStoryTurnEnvelope(JSON.stringify({ reply }));
  assertEquals(parsed.reply, reply);
});

Deno.test("05 Story parser preserves long valid content below its 12,000-character safety bound", () => {
  const reply = makeReply(5000);
  const parsed = parseStoryTurnEnvelope(JSON.stringify({ reply }));
  assertEquals(parsed.reply, reply);
});

Deno.test("06 Group parser preserves exactly 800 Han characters across speech content", () => {
  const content = makeReply(800);
  const parsed = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "character-1", content }],
  }), speaker);
  assertEquals(parsed.errorCode, null);
  assertEquals(parsed.envelope?.speeches[0].content, "江辰遠：" + content);
});

Deno.test("07 Group parser preserves 801 Han characters without trimming", () => {
  const content = makeReply(801);
  const parsed = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "character-1", content }],
  }), speaker);
  assertEquals(parsed.errorCode, null);
  assertEquals(parsed.envelope?.speeches[0].content, "江辰遠：" + content);
});

Deno.test("08 Group parser preserves the 1,000-character target", () => {
  const content = makeReply(1000);
  const parsed = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "character-1", content }],
  }), speaker);
  assertEquals(parsed.errorCode, null);
  assertEquals(parsed.envelope?.speeches[0].content, "江辰遠：" + content);
});

Deno.test("09 Group parser preserves 1,100 characters and does not apply a target-length ceiling", () => {
  const content = makeReply(1100);
  const parsed = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "character-1", content }],
  }), speaker);
  assertEquals(parsed.errorCode, null);
  assertEquals(parsed.envelope?.speeches[0].content, "江辰遠：" + content);
});

Deno.test("10 Group parser preserves long valid content below its 20,000-character safety bound", () => {
  const content = makeReply(5000);
  const parsed = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "character-1", content }],
  }), speaker);
  assertEquals(parsed.errorCode, null);
  assertEquals(parsed.envelope?.speeches[0].content, "江辰遠：" + content);
});

Deno.test("Shared prompt and JSON schemas consistently describe the 800-character main-reply requirement", () => {
  assertEquals(POYOZZ_ROLEPLAY_MIN_REPLY_CHARS, 800);
  for (const mode of ["single", "group"] as const) {
    assertEquals(buildRoleplayResponseGuidelines(mode).includes("至少 800 個中文字元"), true);
  }
  assertEquals(
    String(STORY_TURN_RESPONSE_FORMAT.json_schema.schema.properties.reply.description).includes("至少 800 個中文字元"),
    true,
  );
  assertEquals(
    String(GROUP_TURN_RESPONSE_FORMAT.json_schema.schema.properties.speeches.description).includes("至少 800 個中文字元"),
    true,
  );
});
