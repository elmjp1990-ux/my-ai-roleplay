export type GroupTurnSpeaker = { id: string; name: string; sceneId?: string | null; sceneName?: string; phoneSettings?: Record<string, unknown>; phoneNotifications?: GroupPhoneNotification[] };
export type GroupPhoneNotification = { title: string; body: string };
export type GroupTurnEnvelope = {
  speeches: Array<{ speakerId: string; speakerName: string; content: string; sceneId: string | null; sceneName: string }>;
  phoneUpdates: Array<{ characterId: string; notifications: GroupPhoneNotification[] }>;
  storyWorldState: { storyTime: string; storyLocation: string } | null;
};

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const asText = (value: unknown): string => typeof value === "string" ? value.trim() : "";

/** Keep suggestion positions stable and fill only blank slots from newest-to-oldest prior turns. */
export function mergeGroupSuggestedReplies(currentSuggestions: unknown, previousSuggestionSets: unknown[][] = []): string[] {
  const current = Array.isArray(currentSuggestions) ? currentSuggestions : [];
  return Array.from({ length: 3 }, (_, index) => {
    const value = asText(current[index]);
    if (value) return value;
    for (const previous of previousSuggestionSets) {
      const candidate = Array.isArray(previous) ? asText(previous[index]) : "";
      if (candidate) return candidate;
    }
    return "";
  });
}

export function serializeGroupPhoneUpdatesForRpc(updates: GroupTurnEnvelope["phoneUpdates"]) {
  return updates.map(({ characterId, notifications }) => ({
    character_id: characterId,
    notifications,
  }));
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
  return raw.map(asText).filter(Boolean).slice(0, 8);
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
    return prompts.map((prompt, index) => {
      const title = (prompt.split("|", 1)[0] || "").trim()
        .replace(/\{CHAR\}/g, speaker.name)
        .replace(/\{USER\}/g, asText(playerName) || "玩家")
        .slice(0, 80);
      const previousBody = asText(speaker.phoneNotifications?.[index]?.body);
      return {
        title: title || `手機資訊${index + 1}`,
        body: previousBody.slice(0, 500) || fallbackBodyForLabel(title),
      };
    });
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
      speeches.push({
        speakerId: speaker.id, speakerName: speaker.name,
        content: normalizeGroupDialogueSpeaker(content, speaker.name),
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
      messageText || (!parsedJson ? extractPlainReply(text) : extractEmbeddedReplyText(text));
    if (plainReply) {
      speeches.push(...makeFallbackSpeech(plainReply, speakers));
      warningCount += 1;
    }
  }
  if (!speeches.length) return { envelope: null, errorCode: parsedJson ? "no_valid_speeches" : "empty_or_unrecoverable_output", warningCount };

  // Accept both the current per-character envelope and legacy flat notice
  // records emitted by earlier prompts/models (speaker_id + notice_title/body,
  // or title/body rows). Resolve legacy titles against each character's own
  // configured prompt labels so one malformed member never drops other updates.
  const phoneById = new Map<string, GroupPhoneNotification[]>();
  const normalizePhoneTitle = (value: unknown) => asText(value).replace(/[：:]\s*$/u, "").trim();
  const configuredTitles = (speaker: GroupTurnSpeaker) => configuredPrompts(speaker).map((prompt) =>
    normalizePhoneTitle((prompt.split("|", 1)[0] || "")
      .replace(/\{CHAR\}/g, speaker.name)
      .replace(/\{USER\}/g, asText(playerName) || "玩家")
      .slice(0, 80))
  );
  const addPhoneNotice = (speaker: GroupTurnSpeaker, rawNotice: unknown, preferredIndex?: number) => {
    const notice = asObject(rawNotice);
    const title = asText(notice.title) || asText(notice.notice_title);
    const body = asText(notice.body) || asText(notice.notice_body);
    if (!body) { warningCount += 1; return; }
    const prompts = configuredTitles(speaker);
    const matchedIndex = prompts.findIndex((configuredTitle) => configuredTitle === normalizePhoneTitle(title));
    const index = matchedIndex >= 0 ? matchedIndex : preferredIndex;
    const normalized = { title: title.slice(0, 80), body: body.slice(0, 500) };
    if (prompts.length) {
      const slots = phoneById.get(speaker.id) || Array.from({ length: prompts.length }, () => ({ title: "", body: "" }));
      const targetIndex = index !== undefined && index >= 0 && index < prompts.length
        ? index
        : slots.findIndex((slot) => !slot.body);
      if (targetIndex < 0) { warningCount += 1; return; }
      slots[targetIndex] = normalized;
      phoneById.set(speaker.id, slots);
      if (matchedIndex < 0 && title) warningCount += 1;
      return;
    }
    const existing = phoneById.get(speaker.id) || [];
    if (index === undefined || index >= existing.length) existing.push(normalized);
    else existing[index] = normalized;
    phoneById.set(speaker.id, existing.slice(0, 8));
  };
  const rawPhoneUpdates = Array.isArray(root.phone_updates) ? root.phone_updates : [];
  if (!Array.isArray(root.phone_updates)) warningCount += 1;
  for (const item of rawPhoneUpdates) {
    const row = asObject(item);
    const speakerId = asText(row.character_id) || asText(row.speaker_id) ||
      asText(row.characterId) || asText(row.speakerId);
    const speakerName = asText(row.character_name) || asText(row.speaker_name) ||
      asText(row.characterName) || asText(row.speakerName);
    const speaker = byId.get(speakerId) || speakers.find((candidate) => candidate.name === speakerName) || null;
    const nestedNotices = [row.notifications, row.updates, row.notice].find(Array.isArray) as unknown[] | undefined;
    if (nestedNotices) {
      if (!speaker) { warningCount += 1; continue; }
      nestedNotices.slice(0, 8).forEach((notice: unknown, index: number) => addPhoneNotice(speaker, notice, index));
      continue;
    }
    const hasFlatNotice = Boolean(asText(row.title) || asText(row.notice_title) || asText(row.body) || asText(row.notice_body));
    if (!hasFlatNotice) { warningCount += 1; continue; }
    if (speaker) {
      addPhoneNotice(speaker, row);
      continue;
    }
    // Legacy flat rows often omit a character id but retain the exact title
    // configured on the owning character card. Apply only to matching fields.
    const title = asText(row.title) || asText(row.notice_title);
    const matches = speakers.filter((candidate) => configuredTitles(candidate).includes(normalizePhoneTitle(title)));
    if (!matches.length) { warningCount += 1; continue; }
    for (const candidate of matches) addPhoneNotice(candidate, row);
  }

  const phoneUpdates: GroupTurnEnvelope["phoneUpdates"] = speakers.map((speaker) => {
    const prompts = configuredPrompts(speaker);
    const supplied = phoneById.get(speaker.id) || [];
    const previous = fallbackNotifications(speaker, playerName);
    if (prompts.length) {
      const notifications = prompts.map((prompt, index) => {
        const configuredTitle = (prompt.split("|", 1)[0] || "").trim()
          .replace(/\{CHAR\}/g, speaker.name)
          .replace(/\{USER\}/g, asText(playerName) || "玩家")
          .slice(0, 80);
        const candidate = supplied[index];
        const body = asText(candidate?.body).slice(0, 500) || previous[index]?.body || fallbackBodyForLabel(configuredTitle);
        if (!candidate?.body) warningCount += 1;
        return { title: configuredTitle || candidate?.title || `手機資訊${index + 1}`, body };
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
  const storyTime = (asText(rawWorldState.story_time) || asText(rawWorldState.time)).slice(0, 80);
  const storyLocation = (asText(rawWorldState.story_location) || asText(rawWorldState.location)).slice(0, 120);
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
