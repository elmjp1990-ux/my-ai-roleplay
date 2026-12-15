const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function optionalUuid(value) {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "string" && UUID_PATTERN.test(value) ? value : null;
}

function cleanProviderText(raw) {
  return raw.trim()
    .replace(/^\uFEFF/, "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\x60{3}(?:json)?\s*/i, "")
    .replace(/\s*\x60{3}$/, "")
    .trim();
}

function extractJsonStringField(text, fieldName) {
  const objectStart = text.indexOf("{");
  if (objectStart < 0) return "";
  const keyIndex = text.indexOf(JSON.stringify(fieldName), objectStart);
  if (keyIndex < 0) return "";
  const colonIndex = text.indexOf(":", keyIndex + fieldName.length + 2);
  if (colonIndex < 0) return "";
  let start = colonIndex + 1;
  while (/\s/.test(text[start] || "")) start += 1;
  if (text[start] !== '"') return "";
  let escaped = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (escaped) escaped = false;
    else if (char === "\\") escaped = true;
    else if (char === '"') {
      try {
        const value = JSON.parse(text.slice(start, index + 1));
        return typeof value === "string" ? value : "";
      } catch { return ""; }
    }
  }
  return "";
}

function extractJsonIntegerField(text, fieldName) {
  const objectStart = text.indexOf("{");
  if (objectStart < 0) return undefined;
  const keyIndex = text.indexOf(JSON.stringify(fieldName), objectStart);
  if (keyIndex < 0) return undefined;
  const colonIndex = text.indexOf(":", keyIndex + fieldName.length + 2);
  if (colonIndex < 0) return undefined;
  const remainder = text.slice(colonIndex + 1).trimStart();
  const match = remainder.match(/^-?\d+(?=\s*[,}])/);
  return match ? Number(match[0]) : undefined;
}

function parseJsonObject(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw !== "string") return null;
  const cleaned = cleanProviderText(raw);
  try {
    const value = JSON.parse(cleaned);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      const value = JSON.parse(cleaned.slice(start, end + 1));
      return value && typeof value === "object" && !Array.isArray(value) ? value : null;
    } catch {
      return null;
    }
  }
}

function inferEncounterNpcSpeakerFromNarration(line) {
  const narration = String(line || "").replace(/^\s*\*|\*\s*$/gu, "");
  const match = narration.match(/(我哥|你哥|哥哥|我姐|你姐|姐姐|姊姊|我弟|你弟|弟弟|我妹|你妹|妹妹)(?=[^。！？!?]{0,36}(?:說|道|回答|回道|開口|問道|喊道))/u);
  if (!match) return "";
  return ({ "我哥": "你哥", "哥哥": "你哥", "我姐": "你姐", "姐姐": "你姐", "姊姊": "你姊", "我弟": "你弟", "弟弟": "你弟", "我妹": "你妹", "妹妹": "你妹" })[match[1]] || match[1];
}

function normalizeEncounterDialogueSpeaker(reply, characterName) {
  const name = typeof characterName === "string" ? characterName.trim().slice(0, 80) : "";
  if (!name) return reply;
  let pendingNpcSpeaker = "";
  return String(reply || "").split(/\r?\n/u).map((line) => {
    if (!line.trim()) return line;
    if (/^\s*(?:\*(?!\*)[\s\S]+?\*(?!\*)|\*\*[\s\S]+?\*\*)\s*$/u.test(line)) {
      pendingNpcSpeaker = inferEncounterNpcSpeakerFromNarration(line);
      return line;
    }
    if (/^\s*[^:：\n]{1,40}[:：]\s*/u.test(line)) {
      pendingNpcSpeaker = "";
      return line;
    }
    const speaker = pendingNpcSpeaker || name;
    pendingNpcSpeaker = "";
    return speaker + "：" + line.trim();
  }).join("\n");
}

export function formatTaipeiCurrentTime(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day + "T" +
    values.hour + ":" + values.minute + ":" + values.second + "+08:00";
}

export function parseEncounterTurnOutput(raw, characterName = "") {
  let value = parseJsonObject(raw);
  if (!value && typeof raw === "string") {
    const cleaned = cleanProviderText(raw);
    // Recover only a complete JSON string from the top-level reply field when
    // the provider truncates its envelope. Never expose malformed JSON syntax.
    const recoveredReply = extractJsonStringField(cleaned, "reply");
    if (recoveredReply.trim()) {
      value = {
        reply: recoveredReply,
        affinity_delta: extractJsonIntegerField(cleaned, "affinity_delta"),
        illustration_id: extractJsonStringField(cleaned, "illustration_id"),
        scene_background_id: extractJsonStringField(cleaned, "scene_background_id"),
      };
    } else if (cleaned && !cleaned.startsWith("{") && !cleaned.startsWith("[")) {
      // Some providers return plain text despite JSON mode.
      value = { reply: cleaned };
    }
  }
  if (!value) return null;
  const reply = normalizeEncounterDialogueSpeaker(typeof value.reply === "string" ? value.reply.trim() : "", characterName);
  // Length is a generation target, not a save gate: preserve usable replies
  // even when the model drifts shorter or longer than requested.
  if (!reply) return null;

  const rawSuggestions = Array.isArray(value.suggested_replies ?? value.suggestedReplies)
    ? (value.suggested_replies ?? value.suggestedReplies) : [];
  // Keep empty slots and their positions so Encounter can backfill only those
  // slots from the most recent earlier successful AI turns.
  const suggestedReplies = rawSuggestions.slice(0, 3)
    .map((item) => typeof item === "string" ? item.trim() : "");
  const storyTime = typeof value.story_time === "string" ? value.story_time.trim().slice(0, 80) : "";
  const rawDelta = value.affinity_delta ?? value.affinityDelta;
  const affinityDelta = Number.isInteger(rawDelta) && rawDelta >= -3 && rawDelta <= 3 ? rawDelta : 0;
  const illustrationId = optionalUuid(value.illustration_id ?? value.illustrationId);
  const sceneBackgroundId = optionalUuid(value.scene_background_id ?? value.sceneBackgroundId);
  const rawRelationshipEvent = value.relationship_event && typeof value.relationship_event === "object" && !Array.isArray(value.relationship_event)
    ? value.relationship_event : null;
  const eventType = typeof rawRelationshipEvent?.event_type === "string" ? rawRelationshipEvent.event_type.trim() : "";
  const allowedRelationshipEvents = new Set(["confession_accepted","engagement","marriage","divorce","breakup"]);
  const playerConfirmation = typeof rawRelationshipEvent?.player_confirmation === "string" ? rawRelationshipEvent.player_confirmation.trim().slice(0,180) : "";
  const characterConfirmation = typeof rawRelationshipEvent?.character_confirmation === "string" ? rawRelationshipEvent.character_confirmation.trim().slice(0,180) : "";
  const relationshipEvent = allowedRelationshipEvents.has(eventType) && playerConfirmation.length >= 4 && characterConfirmation.length >= 4
    ? { event_type: eventType, player_confirmation: playerConfirmation, character_confirmation: characterConfirmation }
    : null;
  const rawRelationshipInitialization = value.relationship_initialization && typeof value.relationship_initialization === "object" && !Array.isArray(value.relationship_initialization)
    ? value.relationship_initialization : null;
  const initialStatus = typeof rawRelationshipInitialization?.relationship_status === "string"
    ? rawRelationshipInitialization.relationship_status.trim() : "";
  const initialEvidence = typeof rawRelationshipInitialization?.evidence === "string"
    ? rawRelationshipInitialization.evidence.trim().slice(0, 500) : "";
  const relationshipInitialization = ["single","dating","engaged","married","divorced"].includes(initialStatus) && initialEvidence.length >= 6
    ? { relationship_status: initialStatus, evidence: initialEvidence }
    : null;

  return {
    reply,
    ...(storyTime ? { storyTime } : {}),
    suggestedReplies,
    affinityDelta,
    illustrationId,
    sceneBackgroundId,
    ...(relationshipEvent ? { relationshipEvent } : {}),
    ...(relationshipInitialization ? { relationshipInitialization } : {}),
  };
}
