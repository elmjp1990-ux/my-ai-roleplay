import { normalizeRoleplayPunctuation } from "./roleplay-response-guidelines.ts";
import { resolveRoleplaySuggestions, type RoleplaySuggestionSource } from "./roleplay-response-guidelines.ts";
import { resolveStoryTimeContinuity } from "./story-time-continuity.mjs";

export type StoryPhoneEvent = {
  event_type: "message" | "social_post" | "missed_call" | "voice_message" | "notification";
  title: string;
  body: string;
  field_index?: number;
  field_id?: string;
};

export type StoryRelationshipEventCandidate = {
  event_type: "confession_accepted" | "engagement" | "marriage" | "divorce" | "breakup";
  player_confirmation: string;
  character_confirmation: string;
};

export type StoryRelationshipInitializationCandidate = {
  relationship_status: "single" | "dating" | "engaged" | "married" | "divorced";
  evidence: string;
};

export type StoryTurnEnvelope = {
  reply: string;
  relationship_event?: StoryRelationshipEventCandidate;
  relationship_initialization?: StoryRelationshipInitializationCandidate;
  affinity_delta: number;
  affinity_reason: string;
  phone_events: StoryPhoneEvent[];
  suggested_replies: string[];
  suggested_replies_source: RoleplaySuggestionSource;
  output_contract_valid: boolean;
  reply_embedded_metadata_removed?: boolean;
  story_world_state: { story_time: string; story_location: string } | null;
};

export type StoryTurnEnvelopeOptions = {
  configuredPrompts?: string[];
  configuredFieldIds?: string[];
  currentUserMessage?: string;
  playerName?: string;
  characterName?: string;
  currentStoryWorldState?: { story_time?: string; story_location?: string } | null;
  currentPhoneStates?: Array<{ field_index: number; field_id?: string; title: string; body: string }>;
  previousSuggestedReplies?: string[];
};

const allowedPhoneEventTypes = new Set([
  "message",
  "social_post",
  "missed_call",
  "voice_message",
  "notification",
]);

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const boundedText = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const normalizePhoneFieldTitle = (value: unknown): string =>
  boundedText(value, 200).normalize("NFKC").replace(/\s+/g, "").toLocaleLowerCase();

const canonicalPhoneFieldTitle = (value: unknown, playerName: string, characterName: string): string => {
  let title = normalizePhoneFieldTitle(value);
  const player = normalizePhoneFieldTitle(playerName);
  const character = normalizePhoneFieldTitle(characterName);
  if (player) title = title.replaceAll(player, "{user}");
  title = title.replace(/(?:你|妳|玩家|\{user\})/gu, "{user}");
  if (character) title = title.replaceAll(character, "{char}");
  title = title.replace(/\{char\}/gu, "{char}");
  return title;
};

const isGenericPhoneFallbackBody = (value: unknown): boolean => {
  const body = boundedText(value, 600).normalize("NFKC").replace(/[。.!！?？]+$/u, "").trim();
  return [
    "目前沒有足夠資訊",
    "目前沒有新的手機訊息",
    "目前沒有待辦事項",
    "目前尚未有更新",
    "目前沒有更新",
    "尚無更新",
  ].includes(body);
};

const hasExplicitPhoneSendAction = (message: string): boolean =>
  /(?:我|玩家).{0,24}(?:傳|發|傳送)\s*(?:一則|一封)?\s*(?:訊息|簡訊|LINE|line).{0,12}(?:給|給了)|(?:我|玩家).{0,24}(?:撥打|打電話).{0,12}給/i.test(message);

const isLikelyPlayerOriginMessage = (event: StoryPhoneEvent, playerName: string): boolean => {
  const source = `${event.title} ${event.body}`;
  const genericPlayerSource = /(?:玩家|你)(?:的)?(?:簡訊|訊息|LINE)|(?:簡訊|訊息|LINE).{0,12}(?:來自|由)(?:玩家|你)/i.test(source);
  const normalizedSource = source.toLocaleLowerCase();
  const normalizedPlayerName = playerName.toLocaleLowerCase();
  const namedPlayerSource = Boolean(playerName && playerName !== "玩家" && [
    `${normalizedPlayerName}的簡訊`,
    `${normalizedPlayerName}的訊息`,
    `${normalizedPlayerName}的line`,
    `${normalizedPlayerName}傳來`,
    `${normalizedPlayerName}發來`,
    `來自${normalizedPlayerName}`,
    `由${normalizedPlayerName}發送`,
  ].some((token) => normalizedSource.includes(token)));
  return genericPlayerSource || namedPlayerSource;
};

const fallbackBodyForLabel = (label: string): string => {
  if (/(?:最近|最新|收到).*(?:手機)?(?:訊息|簡訊)|(?:手機)?(?:訊息|簡訊).*(?:最近|最新|收到)/.test(label)) {
    return "目前沒有新的手機訊息";
  }
  if (/代辦|待辦|未完成事項/.test(label)) return "目前沒有待辦事項";
  return "目前沒有足夠資訊";
};

/** Extract only clothing the player explicitly states in their current message. */
const extractExplicitPlayerAppearance = (message: string): string => {
  const match = boundedText(message, 12000).match(
    /(?:穿著|穿着|身穿|換上|换上|穿上|套著|套着|披著|披着)([^，。！？；;\n*]{2,100})/u,
  );
  return boundedText(match?.[1], 100).replace(/[，、\s]+$/u, "");
};

/**
 * Only normalizes freshly generated Story replies (this parser is not used to
 * render stored history). Preserve explicit NPC speakers and narration; any
 * otherwise-unlabelled spoken line belongs to the active character.
 */
function inferStoryNpcSpeakerFromNarration(line: string): string {
  const narration = String(line || "").replace(/^\s*\*|\*\s*$/gu, "");
  const match = narration.match(/(我哥|你哥|哥哥|我姐|你姐|姐姐|姊姊|我弟|你弟|弟弟|我妹|你妹|妹妹)(?=[^。！？!?]{0,36}(?:說|道|回答|回道|開口|問道|喊道))/u);
  if (!match) return "";
  return ({ "我哥": "你哥", "哥哥": "你哥", "我姐": "你姐", "姐姐": "你姐", "姊姊": "你姊", "我弟": "你弟", "弟弟": "你弟", "我妹": "你妹", "妹妹": "你妹" } as Record<string, string>)[match[1]] || match[1];
}

export function normalizeStoryDialogueSpeaker(reply: string, characterName: string): string {
  const name = boundedText(characterName, 80);
  if (!name) return reply;
  let pendingNpcSpeaker = "";
  return String(reply || "").split(/\r?\n/u).map((line) => {
    if (!line.trim()) return line;
    if (/^\s*(?:\*(?!\*)[\s\S]+?\*(?!\*)|\*\*[\s\S]+?\*\*)\s*$/u.test(line)) {
      pendingNpcSpeaker = inferStoryNpcSpeakerFromNarration(line);
      return line;
    }
    const explicitSpeaker = line.match(/^\s*([^:：\n]{1,40})[:：]\s*(.*)$/u);
    if (explicitSpeaker) {
      pendingNpcSpeaker = "";
      const outerSpeaker = explicitSpeaker[1].trim();
      const nestedNpc = explicitSpeaker[2].match(/^(我哥|你哥|哥哥|我姐|你姐|姐姐|姊姊|你姊|我弟|你弟|弟弟|我妹|你妹|妹妹)[:：]\s*(.*)$/u);
      // Some models double-prefix an NPC line with the active character name.
      // The inner explicit NPC label is authoritative; do not attach the active avatar.
      if (outerSpeaker === name && nestedNpc) return nestedNpc[1] + "：" + nestedNpc[2].trim();
      return line;
    }
    const speaker = pendingNpcSpeaker || name;
    pendingNpcSpeaker = "";
    return speaker + "：" + line.trim();
  }).join("\n");
}

const promptLabel = (prompt: string, characterName: string, playerName: string): string =>
  (prompt.split("|", 1)[0] || "").trim()
    .replace(/\{CHAR\}/g, characterName)
    .replace(/\{USER\}/g, playerName)
    .slice(0, 80);

const isPlayerAppearancePrompt = (prompt: string, label: string): boolean => {
  const instruction = prompt.includes("|") ? prompt.slice(prompt.indexOf("|") + 1) : "";
  const source = (label + " " + instruction).toLocaleLowerCase();
  const refersToPlayer = prompt.includes("{USER}") || /玩家|你的|妳的|player|\buser\b|\byou\b/u.test(source);
  const refersToAppearance = /衣著|衣着|穿著|穿着|服裝|服饰|穿搭|姿勢|姿势|外觀|外貌|appearance|outfit|clothing|posture/u.test(source);
  return refersToPlayer && refersToAppearance;
};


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

function extractStoryJsonObject(text: string): string {
  let start = -1, depth = 0, inString = false, escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (start < 0) {
      if (char === "{") { start = index; depth = 1; }
      continue;
    }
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

function extractEmbeddedStoryReplyText(text: string): string {
  const match = text.match(/"reply"\s*:\s*"((?:\\.|[^"\\])*)"/s);
  if (!match?.[1]) return "";
  try {
    const decoded = JSON.parse('"' + match[1] + '"');
    return typeof decoded === "string" ? decoded.trim().slice(0, 12000) : "";
  } catch {
    return "";
  }
}

/**
 * Parses the single-call Story response envelope.
 * When author-configured phone fields exist, the server enforces their exact
 * count/order and safe empty-state copy rather than trusting model compliance.
 */
export function parseStoryTurnEnvelope(raw: string, options: StoryTurnEnvelopeOptions = {}): StoryTurnEnvelope {
  const previousSuggestions = resolveRoleplaySuggestions([], options.previousSuggestedReplies);
  const fallbackPhoneEvents: StoryPhoneEvent[] = (options.configuredPrompts ?? []).slice(0, 8).map((prompt, index) => {
    const label = promptLabel(prompt, boundedText(options.characterName, 80) || "角色", boundedText(options.playerName, 80) || "玩家");
    const fieldId = boundedText(options.configuredFieldIds?.[index], 120);
    const prior = (options.currentPhoneStates ?? []).find((state) =>
      Boolean(fieldId && state.field_id === fieldId) && boundedText(state.body, 600)
    ) ?? (options.currentPhoneStates ?? []).find((state) =>
      (!state.field_id || state.field_id.startsWith("legacy-")) &&
      canonicalPhoneFieldTitle(state.title, boundedText(options.playerName, 80) || "玩家", boundedText(options.characterName, 80) || "角色") ===
        canonicalPhoneFieldTitle(label, boundedText(options.playerName, 80) || "玩家", boundedText(options.characterName, 80) || "角色") &&
      boundedText(state.body, 600)
    );
    return {
      event_type: "notification",
      title: label,
      body: prior ? boundedText(prior.body, 600) : fallbackBodyForLabel(label),
      field_index: index,
      ...(fieldId ? { field_id: fieldId } : {}),
    };
  });
  const cleanedFallbackReply = stripEmbeddedTurnMetadata(raw.trim());
  const fallback: StoryTurnEnvelope = {
    reply: normalizeStoryDialogueSpeaker(cleanedFallbackReply.text, options.characterName || ""),
    affinity_delta: 0,
    affinity_reason: "",
    phone_events: fallbackPhoneEvents,
    suggested_replies: previousSuggestions.suggestions,
    suggested_replies_source: previousSuggestions.source,
    output_contract_valid: false,
    ...(cleanedFallbackReply.removed ? { reply_embedded_metadata_removed: true } : {}),
    story_world_state: options.currentStoryWorldState?.story_time
      ? {
          story_time: resolveStoryTimeContinuity(
            options.currentStoryWorldState.story_time,
            options.currentStoryWorldState.story_time,
            options.currentUserMessage ?? "",
            cleanedFallbackReply.text,
            (options.currentPhoneStates ?? []).map((state) => boundedText(state.body, 600)).join("\\n"),
          ),
          story_location: boundedText(options.currentStoryWorldState.story_location, 120),
        }
      : null,
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const recoveredObject = extractStoryJsonObject(raw);
    if (!recoveredObject) {
      const embeddedReply = extractEmbeddedStoryReplyText(raw);
      return embeddedReply
        ? { ...fallback, reply: normalizeStoryDialogueSpeaker(stripEmbeddedTurnMetadata(embeddedReply).text, options.characterName || "") }
        : fallback;
    }
    try {
      parsed = JSON.parse(recoveredObject);
    } catch {
      const embeddedReply = extractEmbeddedStoryReplyText(raw);
      return embeddedReply
        ? { ...fallback, reply: normalizeStoryDialogueSpeaker(stripEmbeddedTurnMetadata(embeddedReply).text, options.characterName || "") }
        : fallback;
    }
  }

  const value = asObject(parsed);
  if (!value) return fallback;
  const rawReply = boundedText(value.reply, 12000);
  const cleanedReply = stripEmbeddedTurnMetadata(rawReply);
  const reply = normalizeRoleplayPunctuation(normalizeStoryDialogueSpeaker(cleanedReply.text, options.characterName || ""));
  if (!reply) return { ...fallback, reply: "" };

  const rawRelationshipEvent = asObject(value.relationship_event);
  const relationshipEventType = boundedText(rawRelationshipEvent?.event_type, 40);
  const relationshipEvent = ["confession_accepted","engagement","marriage","divorce","breakup"].includes(relationshipEventType)
    ? {
      event_type: relationshipEventType as StoryRelationshipEventCandidate["event_type"],
      player_confirmation: boundedText(rawRelationshipEvent?.player_confirmation, 180),
      character_confirmation: boundedText(rawRelationshipEvent?.character_confirmation, 180),
    }
    : null;
  const verifiedRelationshipEvent = relationshipEvent &&
    relationshipEvent.player_confirmation.length >= 4 &&
    relationshipEvent.character_confirmation.length >= 4
    ? relationshipEvent : null;

  const rawRelationshipInitialization = asObject(value.relationship_initialization);
  const initialStatus = boundedText(rawRelationshipInitialization?.relationship_status, 20);
  const initialEvidence = boundedText(rawRelationshipInitialization?.evidence, 500);
  const relationshipInitialization = ["single","dating","engaged","married","divorced"].includes(initialStatus)
    && initialEvidence.length >= 6
    ? {
      relationship_status: initialStatus as StoryRelationshipInitializationCandidate["relationship_status"],
      evidence: initialEvidence,
    }
    : null;

  const rawDelta = value.affinity_delta;
  const affinityDelta = typeof rawDelta === "number" && Number.isInteger(rawDelta) && rawDelta >= -3 && rawDelta <= 3
    ? Number(rawDelta)
    : 0;

  const parsedPhoneEvents: Array<StoryPhoneEvent | null> = [];
  if (Array.isArray(value.phone_events)) {
    for (const item of value.phone_events.slice(0, 8)) {
      const event = asObject(item);
      if (!event || typeof event.event_type !== "string" || !allowedPhoneEventTypes.has(event.event_type)) {
        parsedPhoneEvents.push(null);
        continue;
      }
      const title = boundedText(event.title, 80);
      const body = boundedText(event.body, 600);
      if (!title || !body) {
        parsedPhoneEvents.push(null);
        continue;
      }
      const explicitFieldIndex = typeof event.field_index === "number" && Number.isInteger(event.field_index)
        && event.field_index >= 0 && event.field_index < 8 ? event.field_index : null;
      const explicitFieldId = boundedText(event.field_id, 120);
      parsedPhoneEvents.push({
        event_type: event.event_type as StoryPhoneEvent["event_type"],
        title,
        body,
        ...(explicitFieldIndex === null ? {} : { field_index: explicitFieldIndex }),
        ...(explicitFieldId ? { field_id: explicitFieldId } : {}),
      });
    }
  }

  let phoneEvents = parsedPhoneEvents.filter((event): event is StoryPhoneEvent => event !== null);
  const configuredPrompts = (options.configuredPrompts ?? []).map((item) => boundedText(item, 500)).filter(Boolean).slice(0, 8);
  const configuredFieldIds = (options.configuredFieldIds ?? []).map((item) => boundedText(item, 120)).slice(0, 8);
  const explicitSend = hasExplicitPhoneSendAction(options.currentUserMessage ?? "");
  const playerName = boundedText(options.playerName, 80) || "玩家";
  const explicitPlayerAppearance = extractExplicitPlayerAppearance(options.currentUserMessage ?? "");
  const explicitPlayerAppearanceIndex = configuredPrompts.findIndex((prompt) =>
    isPlayerAppearancePrompt(prompt, promptLabel(prompt, boundedText(options.characterName, 80) || "角色", playerName))
  );
  if (configuredPrompts.length === 0) {
    phoneEvents = phoneEvents.filter((event) => explicitSend || !options.currentUserMessage?.trim() || (event.event_type !== "message" && !isLikelyPlayerOriginMessage(event, playerName)));
  } else {
    phoneEvents = configuredPrompts.map((prompt, index) => {
      const label = promptLabel(prompt, boundedText(options.characterName, 80) || "角色", playerName);
      // Explicit field_index takes priority over array order. Legacy outputs still use their original position.
      const stableIdCandidate = configuredFieldIds[index]
        ? parsedPhoneEvents.find((event) => event?.field_id === configuredFieldIds[index])
        : undefined;
      const indexedCandidate = parsedPhoneEvents.find((event) =>
        event && (!event.field_id || event.field_id === configuredFieldIds[index]) &&
        typeof event.field_index === "number" && event.field_index === index
      );
      const rawPositionalCandidate = parsedPhoneEvents[index];
      const positionalCandidate = rawPositionalCandidate &&
        (!rawPositionalCandidate.field_id || rawPositionalCandidate.field_id === configuredFieldIds[index])
        ? rawPositionalCandidate : undefined;
      const candidate = stableIdCandidate ?? indexedCandidate ?? (positionalCandidate && typeof positionalCandidate.field_index !== "number"
        ? positionalCandidate : undefined);
      if (index === explicitPlayerAppearanceIndex && explicitPlayerAppearance) {
        return {
          event_type: "notification",
          title: label,
          body: `${playerName}目前穿著${explicitPlayerAppearance}`,
          ...(configuredFieldIds[index] ? { field_id: configuredFieldIds[index] } : {}),
        };
      }
      // Stable field_id is authoritative across renames and reorderings.
      // Legacy field_index remains a positional compatibility hint only. Legacy outputs
      // without field_index still require canonical title matching.
      const candidateHasExplicitIndex = candidate
        && typeof (candidate as StoryPhoneEvent & { field_index?: number }).field_index === "number";
      const candidateHasWrongTitle = candidate && !candidate.field_id && !candidateHasExplicitIndex
        && canonicalPhoneFieldTitle(candidate.title, playerName, boundedText(options.characterName, 80) || "角色")
          !== canonicalPhoneFieldTitle(label, playerName, boundedText(options.characterName, 80) || "角色");
      const explicitPlayerMessage = explicitSend && candidate?.event_type === "message";
      // field_index is the author's configured row identity. Canonicalize the
      // player/character display-name aliases before checking whether a prior
      // snapshot still belongs to this row.
      const priorState = (options.currentPhoneStates ?? []).find((state) =>
        Boolean(configuredFieldIds[index] && state.field_id === configuredFieldIds[index]) &&
        boundedText(state.body, 600)
      ) ?? (options.currentPhoneStates ?? []).find((state) =>
        (!state.field_id || state.field_id.startsWith("legacy-")) &&
        canonicalPhoneFieldTitle(state.title, playerName, boundedText(options.characterName, 80) || "角色")
          === canonicalPhoneFieldTitle(label, playerName, boundedText(options.characterName, 80) || "角色")
        && boundedText(state.body, 600)
      );
      if (!candidate || (candidateHasWrongTitle && !explicitPlayerMessage) || (!explicitSend && isLikelyPlayerOriginMessage(candidate, playerName))) {
        return {
          event_type: "notification",
          title: label,
          body: priorState ? boundedText(priorState.body, 600) : fallbackBodyForLabel(label),
          ...(configuredFieldIds[index] ? { field_id: configuredFieldIds[index] } : {}),
        };
      }
      const candidateBody = candidate.body || fallbackBodyForLabel(label);
      // Generic "no information" placeholders are not updates. They must never
      // erase a previously meaningful snapshot; other valid fields still update.
      const preservePrior = isGenericPhoneFallbackBody(candidateBody)
        && priorState
        && !isGenericPhoneFallbackBody(priorState.body);
      return {
        // Story Phone stores the latest value for each author-configured field.
        // Never create a separate message/call/social history timeline.
        event_type: "notification",
        title: label,
        body: (preservePrior ? boundedText(priorState.body, 600) : candidateBody)
          .replace(/\\s*[\\r\\n]+\\s*/g, "；").slice(0, 600),
        ...(configuredFieldIds[index] ? { field_id: configuredFieldIds[index] } : {}),
      };
    });
  }

  const rawSuggestions = Array.isArray(value.suggested_replies)
    ? value.suggested_replies
    : Array.isArray(value.suggestedReplies)
    ? value.suggestedReplies
    : Array.isArray(value.suggestions)
    ? value.suggestions
    : [];
  // Keep this turn's fresh suggestions and fill only missing slots from the previous AI set.
  const suggestionResolution = resolveRoleplaySuggestions(rawSuggestions, options.previousSuggestedReplies);
  const suggestedReplies = suggestionResolution.suggestions.map(normalizeRoleplayPunctuation);

  const rawWorldState = asObject(value.story_world_state);
  const proposedStoryTime = boundedText(rawWorldState?.story_time, 80);
  const storyLocation = boundedText(rawWorldState?.story_location, 120) ||
    boundedText(options.currentStoryWorldState?.story_location, 120);
  const previousWorldState = options.currentStoryWorldState;
  const storyTime = resolveStoryTimeContinuity(
    previousWorldState?.story_time,
    proposedStoryTime,
    options.currentUserMessage ?? "",
    reply,
    phoneEvents.map((event) => event.body).join("\\n"),
  );
  const storyWorldState = storyTime
    ? { story_time: storyTime, story_location: storyLocation }
    : null;

  return {
    reply,
    ...(verifiedRelationshipEvent ? { relationship_event: verifiedRelationshipEvent } : {}),
    ...(relationshipInitialization ? { relationship_initialization: relationshipInitialization } : {}),
    affinity_delta: affinityDelta,
    affinity_reason: boundedText(value.affinity_reason, 280),
    phone_events: phoneEvents,
    suggested_replies: suggestedReplies,
    suggested_replies_source: suggestionResolution.source,
    output_contract_valid: !cleanedReply.removed,
    ...(cleanedReply.removed ? { reply_embedded_metadata_removed: true } : {}),
    story_world_state: storyWorldState,
  };
}
