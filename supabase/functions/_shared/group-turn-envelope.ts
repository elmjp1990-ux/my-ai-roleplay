import { buildStoryPhoneFieldConfigs, buildStoryPhonePrompts } from "./story-phone-fields.ts";
import { resolveRoleplaySuggestions } from "./roleplay-response-guidelines.ts";

export type GroupTurnSpeaker = { id: string; name: string; sceneId?: string | null; sceneName?: string; phoneSettings?: Record<string, unknown>; phoneNotifications?: GroupPhoneNotification[] };
export type GroupPhoneNotification = { title: string; body: string; field_index?: number; field_id?: string };
export type GroupTurnEnvelope = {
  speeches: Array<{ speakerId: string; speakerName: string; content: string; sceneId: string | null; sceneName: string }>;
  phoneUpdates: Array<{ characterId: string; notifications: GroupPhoneNotification[] }>;
  storyWorldState: { storyTime: string; storyLocation: string } | null;
};

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const asText = (value: unknown): string => typeof value === "string" ? value.trim() : "";

export function parseGroupSuggestedRepliesDetailed(raw: string, previousSuggestions: unknown = []) {
  const objectText = extractJsonObject(asText(raw));
  let root: Record<string, unknown> = {};
  if (objectText) {
    try { root = asObject(JSON.parse(objectText)); } catch { /* Reuse only a prior AI suggestion set. */ }
  }
  const suggestions = Array.isArray(root.suggested_replies) ? root.suggested_replies
    : Array.isArray(root.suggestedReplies) ? root.suggestedReplies
    : Array.isArray(root.suggestions) ? root.suggestions
    : [];
  return resolveRoleplaySuggestions(suggestions, previousSuggestions);
}

export function parseGroupSuggestedReplies(raw: string, previousSuggestions: unknown = []): string[] {
  return parseGroupSuggestedRepliesDetailed(raw, previousSuggestions).suggestions;
}

export function serializeGroupPhoneUpdatesForRpc(updates: GroupTurnEnvelope["phoneUpdates"]) {
  return updates.map(({ characterId, notifications }) => ({
    character_id: characterId,
    notifications: notifications.map((notice, fieldIndex) => ({
      ...notice,
      field_index: notice.field_index ?? fieldIndex,
    })),
  }));
}


/**
 * Some models duplicate the whole control envelope inside a user-facing text
 * field. Remove that metadata tail before dialogue is persisted or rendered.
 * Only line-delimited reserved envelope keys are treated as control data.
 */
function stripEmbeddedTurnMetadata(value: string): { text: string; removed: boolean } {
  const marker = /(?:relationship_event|relationship_initialization|affinity_delta|affinity_reason|phone_events|phone_updates|suggested_replies|suggestedReplies|story_world_state)(?:\\)*["']?\s*:/u.exec(value);
  if (!marker || marker.index < 20) return { text: value.trim(), removed: false };
  const commaIndex = value.lastIndexOf(",", marker.index);
  if (commaIndex < 20) return { text: value.trim(), removed: false };
  const separator = value.slice(commaIndex + 1, marker.index)
    .replace(/\\[rn]/gu, "")
    .replace(/[\s"'{}\\]/gu, "");
  if (separator) return { text: value.trim(), removed: false };
  return {
    text: value.slice(0, commaIndex).replace(/[\s,;]+$/u, "").trim(),
    removed: true,
  };
}

function extractJsonObject(text: string): string {
  let start = -1, depth = 0, inString = false, escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (start < 0) { if (char === "{") { start = index; depth = 1; } continue; }
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return text.slice(start, index + 1);
  }
  return "";
}

function extractPlainReply(text: string): string {
  const normalized = text
    .replace(/^\uFEFF/, "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\x60{3}(?:json)?\s*/i, "")
    .replace(/\s*\x60{3}$/, "")
    .trim();
  if (!normalized || normalized.startsWith("{") || normalized.startsWith("[")) return "";
  return normalized.slice(0, 20000);
}

function inferGroupNpcSpeakerFromNarration(line: string): string {
  const narration = String(line || "").replace(/^\s*\*|\*\s*$/gu, "");
  const match = narration.match(/(我哥|你哥|哥哥|我姐|你姐|姐姐|姊姊|我弟|你弟|弟弟|我妹|你妹|妹妹)(?=[^。！？!?]{0,36}(?:說|道|回答|回道|開口|問道|喊道))/u);
  if (!match) return "";
  return ({ "我哥": "你哥", "哥哥": "你哥", "我姐": "你姐", "姐姐": "你姐", "姊姊": "你姊", "我弟": "你弟", "弟弟": "你弟", "我妹": "你妹", "妹妹": "你妹" })[match[1]] || match[1];
}

function unwrapNestedNpcSpeaker(line: string, activeCharacterName: string): string {
  const outer = String(line || "").match(/^\s*([^:：\n]{1,40})[:：]\s*(.*)$/u);
  if (!outer || outer[1].trim() !== activeCharacterName) return line;
  const nested = outer[2].match(/^(我哥|你哥|哥哥|我姐|你姐|姐姐|姊姊|你姊|我弟|你弟|弟弟|我妹|你妹|妹妹)[:：]\s*(.*)$/u);
  return nested ? nested[1] + "：" + nested[2].trim() : line;
}

function normalizeGroupDialogueSpeaker(reply: string, characterName: string): string {
  const name = String(characterName || "").trim().slice(0, 80);
  if (!name) return reply;
  let pendingNpcSpeaker = "";
  return String(reply || "").split(/\r?\n/u).map((line) => {
    if (!line.trim()) return line;
    const inlineAction = line.match(/^\s*(\*(?!\*)[^*\n]+?\*(?!\*)|\*\*[^*\n]+?\*\*)\s*(\S[\s\S]*)$/u);
    if (inlineAction) {
      const action = inlineAction[1];
      const dialogue = inlineAction[2].trim();
      pendingNpcSpeaker = inferGroupNpcSpeakerFromNarration(action);
      if (/^\s*[^:：\n]{1,40}[:：]\s*/u.test(dialogue)) {
        pendingNpcSpeaker = "";
        return action + "\n" + unwrapNestedNpcSpeaker(dialogue, name);
      }
      const speaker = pendingNpcSpeaker || name;
      pendingNpcSpeaker = "";
      return action + "\n" + speaker + "：" + dialogue;
    }
    if (/^\s*(?:\*(?!\*)[\s\S]+?\*(?!\*)|\*\*[\s\S]+?\*\*)\s*$/u.test(line)) {
      pendingNpcSpeaker = inferGroupNpcSpeakerFromNarration(line);
      return line;
    }
    if (/^\s*[^:：\n]{1,40}[:：]\s*/u.test(line)) {
      pendingNpcSpeaker = "";
      return unwrapNestedNpcSpeaker(line, name);
    }
    const speaker = pendingNpcSpeaker || name;
    pendingNpcSpeaker = "";
    return speaker + "：" + line.trim();
  }).join("\n");
}

function extractEmbeddedReplyText(text: string): string {
  for (const key of ["content", "reply", "text", "message", "output", "response"]) {
    const pattern = new RegExp('"' + key + '"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"', "s");
    const match = text.match(pattern);
    if (!match?.[1]) continue;
    try {
      const decoded = JSON.parse('"' + match[1] + '"');
      if (typeof decoded === "string" && decoded.trim()) return decoded.trim().slice(0, 20000);
    } catch { /* Try the next common reply field. */ }
  }
  return "";
}

function configuredPrompts(speaker: GroupTurnSpeaker): string[] {
  const settings = asObject(speaker.phoneSettings);
  const raw = Array.isArray(settings.noticePrompts) ? settings.noticePrompts
    : Array.isArray(settings.notices) ? settings.notices : [];
  return buildStoryPhonePrompts(raw);
}

function configuredFieldIds(speaker: GroupTurnSpeaker): string[] {
  const settings = asObject(speaker.phoneSettings);
  const raw = Array.isArray(settings.noticePrompts) ? settings.noticePrompts
    : Array.isArray(settings.notices) ? settings.notices : [];
  // Legacy string rows keep title/index compatibility until the author saves
  // them as structured rows with a persistent id in the editor.
  return raw.slice(0, 8).map((item) => item && typeof item === "object" && !Array.isArray(item)
    ? asText(asObject(item).id) || asText(asObject(item).field_id)
    : "");
}

function normalizePhoneTitle(value: unknown): string {
  return asText(value).normalize("NFKC").replace(/\s+/gu, "").toLocaleLowerCase();
}

function configuredPhoneTitles(speaker: GroupTurnSpeaker, playerName: string): string[] {
  return configuredPrompts(speaker).map((prompt) =>
    (prompt.split("|", 1)[0] || "").trim()
      .replace(/\{CHAR\}/g, speaker.name)
      .replace(/\{USER\}/g, asText(playerName) || "玩家")
      .slice(0, 80)
  );
}

/** Remove deleted, renamed, or repurposed old fields before they enter the AI context. */
export function filterGroupPhoneNotificationsToConfiguredFields(
  speaker: GroupTurnSpeaker,
  playerName = "玩家",
): GroupPhoneNotification[] {
  const prompts = configuredPhoneTitles(speaker, playerName);
  const previous = Array.isArray(speaker.phoneNotifications) ? speaker.phoneNotifications : [];
  if (!prompts.length) return previous.slice(0, 8).filter((item) => asText(item.title) && asText(item.body));
  const ids = configuredFieldIds(speaker);
  return prompts.flatMap((title, index) => {
    const stablePrior = ids[index]
      ? previous.find((item) => item.field_id === ids[index])
      : undefined;
    const titleKey = normalizePhoneTitle(title);
    // Title/index compatibility is for legacy snapshots only. A row carrying
    // a stable ID must never be rebound to a different author field.
    const legacyPrevious = previous.filter((item) =>
      !asText(item.field_id) || asText(item.field_id).startsWith("legacy-")
    );
    const titleMatch = legacyPrevious.find((item) => normalizePhoneTitle(item.title) === titleKey);
    const indexedPrior = legacyPrevious.find((item) =>
      Number.isInteger(item.field_index) && item.field_index === index &&
      normalizePhoneTitle(item.title) === titleKey
    );
    const prior = stablePrior ?? titleMatch ?? indexedPrior;
    return prior && asText(prior.body) ? [{
      title, body: asText(prior.body).slice(0, 500), field_index: index,
      ...(ids[index] ? { field_id: ids[index] } : {}),
    }] : [];
  });
}

function fallbackBodyForLabel(label: string): string {
  if (/(?:最近|最新|收到).*(?:手機)?(?:訊息|簡訊)|(?:手機)?(?:訊息|簡訊).*(?:最近|最新|收到)/.test(label)) {
    return "目前沒有新的手機訊息";
  }
  if (/待辦|未完成事項/.test(label)) return "目前沒有待辦事項";
  return "目前沒有足夠資訊";
}

function fallbackNotifications(speaker: GroupTurnSpeaker, playerName: string): GroupPhoneNotification[] {
  const prompts = configuredPrompts(speaker);
  if (prompts.length) {
    const previous = filterGroupPhoneNotificationsToConfiguredFields(speaker, playerName);
    const previousByTitle = new Map(previous.map((item) => [normalizePhoneTitle(item.title), item.body]));
    return configuredPhoneTitles(speaker, playerName).map((title, index) => ({
      title: title || `手機資訊${index + 1}`,
      body: asText(previousByTitle.get(normalizePhoneTitle(title))).slice(0, 500) || fallbackBodyForLabel(title),
      ...(configuredFieldIds(speaker)[index] ? { field_index: index, field_id: configuredFieldIds(speaker)[index] } : {}),
    }));
  }
  return Array.isArray(speaker.phoneNotifications)
    ? speaker.phoneNotifications.slice(0, 8).map((notice) => ({
      title: asText(notice.title).slice(0, 80),
      body: asText(notice.body).slice(0, 500),
    })).filter((notice) => notice.title && notice.body)
    : [];
}

function chooseFallbackSpeaker(text: string, speakers: GroupTurnSpeaker[]): GroupTurnSpeaker {
  const matched = speakers.find((speaker) => speaker.name && text.includes(speaker.name));
  return matched || speakers[0];
}

function makeFallbackSpeech(text: string, speakers: GroupTurnSpeaker[]) {
  const speaker = chooseFallbackSpeaker(text, speakers);
  return speaker && text
    ? [{ speakerId: speaker.id, speakerName: speaker.name, content: text, sceneId: speaker.sceneId ?? null, sceneName: speaker.sceneName ?? "" }]
    : [];
}

export type GroupTurnEnvelopeParseResult = {
  envelope: GroupTurnEnvelope | null;
  errorCode: string | null;
  warningCount: number;
};

/**
 * Character speech is the billable user-facing result. Phone metadata and world
 * state are best-effort side effects: incomplete model metadata is normalized
 * from the last known state instead of invalidating otherwise usable speech.
 */
export function parseGroupTurnEnvelopeDetailed(output: unknown, speakers: GroupTurnSpeaker[], playerName = "玩家"): GroupTurnEnvelopeParseResult {
  let text = typeof output === "string" ? output.trim() : "";
  if (!text || !Array.isArray(speakers) || speakers.length < 1 || speakers.length > 3) {
    return { envelope: null, errorCode: "empty_output_or_roster", warningCount: 0 };
  }
  text = text.replace(/^\uFEFF/, "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  text = text.replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "").trim();

  let root: Record<string, unknown> = {};
  let parsedJson = false;
  try {
    const parsed = JSON.parse(text);
    root = asObject(parsed);
    parsedJson = Object.keys(root).length > 0;
  } catch {
    const jsonObject = extractJsonObject(text);
    if (jsonObject) {
      try {
        root = asObject(JSON.parse(jsonObject));
        parsedJson = Object.keys(root).length > 0;
      } catch { /* Fall through to plain-text speech recovery below. */ }
    }
  }

  const byId = new Map(speakers.map((speaker) => [speaker.id, speaker]));
  const speeches: GroupTurnEnvelope["speeches"] = [];
  let warningCount = 0;
  const rawSpeeches = Array.isArray(root.speeches) ? root.speeches
    : Array.isArray(root.messages) ? root.messages
    : Array.isArray(root.dialogue) ? root.dialogue : [];
  if (rawSpeeches.length) {
    for (const item of rawSpeeches) {
      const row = asObject(item);
      const speakerId = asText(row.speaker_id) || asText(row.character_id);
      const speakerName = asText(row.speaker_name) || asText(row.speakerName) || asText(row.name) || asText(row.speaker);
      const content = asText(row.content) || asText(row.text) || asText(row.dialogue);
      const namedSpeaker = speakers.find((candidate) => candidate.name === speakerName);
      const speaker = byId.get(speakerId) || namedSpeaker ||
        (speakers.length === 1 ? speakers[0] : content ? chooseFallbackSpeaker(content, speakers) : null);
      if (!speaker || !content || content.length > 20000) { warningCount += 1; continue; }
      const cleanedContent = stripEmbeddedTurnMetadata(content);
      if (cleanedContent.removed) warningCount += 1;
      if (!cleanedContent.text) { warningCount += 1; continue; }
      speeches.push({
        speakerId: speaker.id, speakerName: speaker.name,
        content: normalizeGroupDialogueSpeaker(cleanedContent.text, speaker.name),
        sceneId: speaker.sceneId ?? null, sceneName: speaker.sceneName ?? "",
      });
      if (speeches.length === 3) break;
      if (!byId.has(speakerId)) warningCount += 1;
    }
  }

  // Providers may return usable roleplay text with a damaged/missing JSON
  // envelope. Recover dialogue from common text fields or message arrays;
  // optional metadata must never invalidate usable character content.
  if (!speeches.length) {
    const messageRows = Array.isArray(root.messages) ? root.messages : [];
    const messageText = messageRows.map((item) => {
      const row = asObject(item);
      return asText(row.content) || asText(row.text);
    }).filter(Boolean).join("\\n");
    const plainReply = asText(root.reply) || asText(root.content) || asText(root.output) ||
      asText(root.response) || asText(root.text) || asText(root.message) ||
      (typeof root.speeches === "string" ? root.speeches : "") ||
      (typeof root.dialogue === "string" ? root.dialogue : "") ||
      messageText || extractEmbeddedReplyText(text) || (!parsedJson ? extractPlainReply(text) : "");
    if (plainReply) {
      const cleanedReply = stripEmbeddedTurnMetadata(plainReply);
      if (cleanedReply.removed) warningCount += 1;
      speeches.push(...makeFallbackSpeech(cleanedReply.text, speakers));
      warningCount += 1;
    }
  }
  if (!speeches.length) return { envelope: null, errorCode: parsedJson ? "no_valid_speeches" : "empty_or_unrecoverable_output", warningCount };

  // Canonical group phone contract: phone_updates[] -> character_id + notifications[].
  // Every accepted notification is matched to the owning character's configured field
  // by title or stable field index; absent fields retain that character's last saved state.
  const phoneById = new Map<string, GroupPhoneNotification[]>();
  const configuredTitles = (speaker: GroupTurnSpeaker) => configuredPhoneTitles(speaker, playerName);
  const addPhoneNotice = (speaker: GroupTurnSpeaker, rawNotice: unknown, preferredIndex: number) => {
    const notice = asObject(rawNotice);
    const title = asText(notice.title);
    const body = asText(notice.body);
    if (!body) { warningCount += 1; return; }
    const prompts = configuredTitles(speaker);
    const matchedIndex = prompts.findIndex((configuredTitle) => normalizePhoneTitle(configuredTitle) === normalizePhoneTitle(title));
    const explicitIndex = typeof notice.field_index === "number" && Number.isInteger(notice.field_index)
      ? notice.field_index : null;
    const explicitFieldId = asText(notice.field_id);
    const ids = configuredFieldIds(speaker);
    const stableIdIndex = explicitFieldId ? ids.findIndex((id) => id === explicitFieldId) : -1;
    // A supplied stable ID is authoritative: an unknown ID is stale metadata,
    // not permission to fall back to the same array index.
    if (explicitFieldId && stableIdIndex < 0) {
      warningCount += 1;
      return;
    }
    // field_index remains a compatibility hint only when no stable ID is supplied.
    const targetIndex = explicitFieldId ? stableIdIndex
      : explicitIndex !== null ? explicitIndex : title ? matchedIndex : preferredIndex;
    if (prompts.length && (targetIndex < 0 || targetIndex >= prompts.length)) {
      warningCount += 1;
      return;
    }
    if (title && matchedIndex < 0 && explicitIndex === null) {
      warningCount += 1;
      return;
    }
    const canonicalTitle = prompts[targetIndex] || title;
    if (!canonicalTitle) { warningCount += 1; return; }
    const slots = phoneById.get(speaker.id) || [];
    slots[targetIndex] = { title: canonicalTitle, body: body.slice(0, 500), field_index: targetIndex, ...(ids[targetIndex] ? { field_id: ids[targetIndex] } : {}) };
    phoneById.set(speaker.id, slots);
  };
  const rawPhoneUpdates = Array.isArray(root.phone_updates) ? root.phone_updates : [];
  if (!Array.isArray(root.phone_updates)) warningCount += 1;
  for (const item of rawPhoneUpdates) {
    const row = asObject(item);
    const speaker = byId.get(asText(row.character_id));
    if (!speaker || !Array.isArray(row.notifications)) {
      warningCount += 1;
      continue;
    }
    row.notifications.slice(0, 8).forEach((notice: unknown, index: number) => addPhoneNotice(speaker, notice, index));
  }

  const phoneUpdates: GroupTurnEnvelope["phoneUpdates"] = speakers.map((speaker) => {
    const prompts = configuredPrompts(speaker);
    const supplied = phoneById.get(speaker.id) || [];
    const previous = fallbackNotifications(speaker, playerName);
    if (prompts.length) {
      const notifications = prompts.map((prompt, index) => {
        const configuredTitle = configuredPhoneTitles(speaker, playerName)[index];
        const candidate = supplied[index];
        const body = asText(candidate?.body).slice(0, 500) || previous[index]?.body || fallbackBodyForLabel(configuredTitle);
        if (!candidate?.body) warningCount += 1;
        return { title: configuredTitle || candidate?.title || `手機資訊${index + 1}`, body, ...(configuredFieldIds(speaker)[index] ? { field_index: index, field_id: configuredFieldIds(speaker)[index] } : {}) };
      });
      if (supplied.length > prompts.length) warningCount += 1;
      return { characterId: speaker.id, notifications };
    }
    if (!supplied.length) return { characterId: speaker.id, notifications: previous };
    const notifications = supplied.filter((notice) => notice.title && notice.body);
    if (notifications.length !== supplied.length) warningCount += 1;
    return { characterId: speaker.id, notifications: notifications.length ? notifications : previous };
  });

  const rawWorldState = asObject(root.story_world_state);
  const storyTime = asText(rawWorldState.story_time).slice(0, 80);
  const storyLocation = asText(rawWorldState.story_location).slice(0, 120);
  return {
    envelope: {
      speeches,
      phoneUpdates,
      storyWorldState: storyTime || storyLocation ? { storyTime, storyLocation } : null,
    },
    errorCode: null,
    warningCount,
  };
}

export function parseGroupTurnEnvelope(output: unknown, speakers: GroupTurnSpeaker[]): GroupTurnEnvelope | null {
  return parseGroupTurnEnvelopeDetailed(output, speakers).envelope;
}
