import { capMemory, taipeiCurrentDate, type PromptVariableKey, type PromptVariableValues } from "./prompt-variables.ts";

type Row = Record<string, unknown>;
type MessageRow = Row & { id?: string; role?: string; content?: string; created_at?: string; turn_id?: string | null; speaker_type?: string; speaker_snapshot?: Row | null };

export type PromptContextInput = {
  profile?: Row | null;
  character?: Row | null;
  characterSnapshot?: Row | null;
  sessionData?: Row | null;
  messages?: MessageRow[];
  currentUserMessageId?: string;
  group?: (Row & { members?: Row[] }) | null;
  now?: Date;
};

const str = (value: unknown): string => typeof value === "string" ? value.trim() : value == null ? "" : (typeof value === "number" || typeof value === "boolean") ? String(value) : "";
const obj = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const snapshotOf = (member: Row): Row => obj(member.character_snapshot ?? member.characterSnapshot ?? member);
const playerMessage = (m: MessageRow): boolean => m.role === "user" || m.speaker_type === "player";

const formatCharacterPersonality = (value: unknown): string => {
  const profile = obj(value);
  const fields: Array<[string, string, number]> = [
    ["角色人格設定", "coreTraits", 15000],
    ["價值觀與動機", "values", 500],
    ["說話方式", "speechStyle", 500],
    ["行為準則", "behaviorRules", 700],
    ["互動界線", "boundaries", 500],
    ["關係發展節奏", "relationshipPacing", 300],
  ];
  const authoredPersonality = fields
    .map(([label, key, limit]) => [label, str(profile[key]).slice(0, limit)] as const)
    .filter(([, content]) => Boolean(content))
    .map(([label, content]) => `${label}：${content}`)
    .join("\n");
  const sharedRelationshipAgency = [
    "【角色主動性與親密關係共通規則】",
    "依目前劇情、雙方已建立的關係、羈絆、情緒與角色個性，主動採取合理的情感及肢體互動；不要把所有親密進展都留給玩家下指令。",
    "在雙方已明確建立戀愛、伴侶或特殊羈絆，且情境自然、彼此意願清楚時，角色可主動靠近、牽手、擁抱、親吻、調情、表達吸引與渴望，並順勢推進親密情節，不要無故退回疏離或純朋友模式。",
    "玩家已表達意願或情節已自然確認彼此接受時，不要反覆詢問「真的要嗎」「會不會後悔」「你確定嗎」等同義確認，也不要每一步都停下來要求玩家再次批准；用角色自己的反應、行動、情緒和對話自然接續。",
    "不要把主動性理解為強迫、無視拒絕或每回合都硬塞親密內容。若玩家明確拒絕、猶豫、退縮或表達不適，立即尊重並調整；角色仍保有自己的性格、判斷和情感，不是無條件服從。",
    "親密行動需符合角色設定、場景、雙方年齡與平台內容規範；在不適合的情境下自然轉為情感親近或暫緩。",
  ].join("\n");
  return [authoredPersonality, sharedRelationshipAgency].filter(Boolean).join("\n\n").slice(0, 18000);
};


const formatCharacterPreferences = (value: unknown, key: "likes" | "dislikes", label: string): string => {
  const text = str(obj(value)[key]).slice(0, 500);
  return text ? `${label}：${text}` : "";
};

const formatCharacterAppearance = (character: Row): string => [
  str(character.gender) ? `性別：${str(character.gender)}` : "",
  str(character.age) ? `年齡：${str(character.age)}` : "",
  str(character.race) ? `種族：${str(character.race)}` : "",
].filter(Boolean).join("\n").slice(0, 1000);

export function buildPromptVariableValues(input: PromptContextInput): PromptVariableValues {
  const profile = obj(input.profile);
  const character = Object.keys(obj(input.character)).length ? obj(input.character) : obj(input.characterSnapshot);
  const session = obj(input.sessionData);
  const group = obj(input.group);
  const messages = Array.isArray(input.messages) ? input.messages : [];
  const current = (input.currentUserMessageId && messages.find(m => m.id === input.currentUserMessageId)) || [...messages].reverse().find(playerMessage);
  const history = messages.filter(m => m.id !== current?.id).slice(-10).map(m => {
    const speaker = str(obj(m.speaker_snapshot).name) || (playerMessage(m) ? str(profile.nickname) || "玩家" : str(character.name) || "角色");
    const body = str(m.content);
    return body ? `${speaker}：${body}` : "";
  }).filter(Boolean).join("\n");
  const playerTurns = new Set<string>();
  let unkeyedTurns = 0;
  for (const m of messages) {
    if (!playerMessage(m)) continue;
    if (str(m.turn_id)) playerTurns.add(str(m.turn_id)); else unkeyedTurns++;
  }
  const members = Array.isArray(group.members) ? group.members.map(obj) : [];
  const memberNames = members.map(m => str(snapshotOf(m).name)).filter(Boolean);
  const activeId = str(character.id);
  const otherNames = members.filter(m => str(m.character_id ?? snapshotOf(m).id) !== activeId).map(m => str(snapshotOf(m).name)).filter(Boolean);
  const world = str(group.world_background ?? session.world_background ?? session.world ?? character.worldBackground);
  const personaPresets = Array.isArray(profile.persona_presets) ? profile.persona_presets.map(obj) : [];
  const defaultPersona = personaPresets.find(p => p.isDefault === true);
  const playerPersona = str(session.persona) || str(group.player_persona ?? group.playerPersona) || str(defaultPersona?.text);
  const memorySource = session.memories ?? session.memory;
  const memory = Array.isArray(memorySource)
    ? capMemory(memorySource.map((value, index) => {
        if (typeof value === "string") return { text: value, important: false, at: index };
        const item = obj(value);
        return { text: str(item.text ?? item.summary ?? item.content), important: item.important === true, at: Number(item.at) || index };
      }).filter(item => item.text)
        .sort((a, b) => Number(b.important) - Number(a.important) || b.at - a.at)
        .map(item => (item.important ? "【重大記憶】" : "【回憶摘錄】") + "\n" + item.text)
        .join("\n\n"))
    : capMemory(memorySource);
  const values: PromptVariableValues = {
    USER: str(group.player_name ?? group.playerName ?? profile.nickname ?? profile.handle), CHAR: str(character.name),
    USER_DESC: playerPersona, CHAR_DESC: str(character.intro ?? character.description),
    CHAR_STYLE: str(character.style).slice(0, 1000),
    CHAR_PERSONALITY: formatCharacterPersonality(character.personality_profile ?? character.personalityProfile),
    CHAR_LIKES: formatCharacterPreferences(character.personality_profile ?? character.personalityProfile, "likes", "喜歡"),
    CHAR_DISLIKES: formatCharacterPreferences(character.personality_profile ?? character.personalityProfile, "dislikes", "不喜歡／雷點"),
    CHAR_APPEARANCE: formatCharacterAppearance(character),
    USER_GENDER: str(profile.gender), USER_PRONOUN: str(profile.pronoun),
    WORLD: world, SETTING: str(session.setting ?? character.setting ?? world),
    SCENE: str(session.scene ?? group.scene ?? group.initial_scene),
    RELATIONSHIP: str(session.relationship ?? character.relationship), TIME: str(session.time), LOCATION: str(session.location),
    USER_MESSAGE: str(current?.content), CHAT_HISTORY: history, MEMORY: memory, SUMMARY: str(session.summary),
    TURN_COUNT: String(playerTurns.size + unkeyedTurns), CURRENT_DATE: taipeiCurrentDate(input.now),
    CHAR_LIST: memberNames.join("、"), ACTIVE_CHAR: str(character.name), OTHER_CHARS: otherNames.join("、"),
    GROUP_NAME: str(group.name), GROUP_WORLD: world, GROUP_SCENE: str(session.scene ?? group.scene ?? group.initial_scene),
  };
  return values;
}

export function applyPromptVariables(template: unknown, values: PromptVariableValues): string {
  const known = new Set<PromptVariableKey>(Object.keys(values) as PromptVariableKey[]);
  return String(template ?? "").replace(/\{([A-Z][A-Z0-9_]*)\}/g, (literal, key: string) => {
    if (!known.has(key as PromptVariableKey)) return literal;
    return values[key as PromptVariableKey] ?? "";
  });
}