/**
 * Build fixed five-turn summary inputs without allowing message lifecycle changes
 * to invalidate the batch. Live edits are read as current content; deleted or
 * missing messages become explicit tombstones and their content is never used.
 */
const SINGLE_DELETED_MESSAGE = "（此訊息已刪除，內容不納入摘要）";
const SINGLE_MISSING_MESSAGE = "（此訊息已不存在，內容不納入摘要）";
const GROUP_DELETED_MESSAGE = "（此訊息已刪除，內容不納入摘要）";
const GROUP_MISSING_TURN = "（本回合訊息已刪除或不存在，內容不納入摘要）";

function text(value) {
  return value === null || value === undefined ? "" : String(value);
}

function liveMessageContent(message, deletedMarker, missingMarker, expectedRole) {
  if (!message || (expectedRole && text(message.role) !== expectedRole)) {
    return { content: missingMarker, included: false };
  }
  if (message.deleted_at) {
    return { content: deletedMarker, included: false };
  }
  const content = text(message.content).trim();
  if (!content) return { content: missingMarker, included: false };
  return { content, included: true };
}

export function buildSingleStorySummarySource(turns, sourceMessages, characterName = "角色") {
  const byId = new Map((Array.isArray(sourceMessages) ? sourceMessages : [])
    .filter((message) => message && message.id !== null && message.id !== undefined)
    .map((message) => [text(message.id), message]));
  const playerMessages = [];
  const transcriptLines = [];
  const promptMessages = [];
  for (const turn of Array.isArray(turns) ? turns : []) {
    const user = liveMessageContent(byId.get(text(turn.user_message_id)), SINGLE_DELETED_MESSAGE, SINGLE_MISSING_MESSAGE, "user");
    const assistant = liveMessageContent(byId.get(text(turn.assistant_message_id)), SINGLE_DELETED_MESSAGE, SINGLE_MISSING_MESSAGE, "assistant");
    promptMessages.push({ role: "user", content: user.content });
    promptMessages.push({ role: "assistant", content: assistant.content });
    if (user.included) playerMessages.push(user.content);
    transcriptLines.push("【本回合角色手機時間】" + (text(turn.story_time).trim() || "未保存；不可用現實時間補值"));
    transcriptLines.push("玩家：" + user.content);
    transcriptLines.push(text(characterName) + "：" + assistant.content);
  }
  return {
    promptMessages,
    playerMessages,
    transcript: transcriptLines.join("\n"),
    turnCount: Array.isArray(turns) ? turns.length : 0,
  };
}

export function buildGroupStorySummarySource(sourceTurnIds, sourceMessages, turns = []) {
  const grouped = new Map();
  for (const message of Array.isArray(sourceMessages) ? sourceMessages : []) {
    const turnId = text(message?.turn_id);
    if (!turnId) continue;
    if (!grouped.has(turnId)) grouped.set(turnId, []);
    grouped.get(turnId).push(message);
  }
  const playerMessages = [];
  const transcriptLines = [];
  const turnsById = new Map((Array.isArray(turns) ? turns : []).map((turn) => [text(turn.id), turn]));
  for (const turnId of Array.isArray(sourceTurnIds) ? sourceTurnIds : []) {
    const turn = turnsById.get(text(turnId));
    transcriptLines.push("【本回合角色手機時間】" + (text(turn?.story_time).trim() || "未保存；不可用現實時間補值"));
    const turnMessages = grouped.get(text(turnId)) || [];
    if (!turnMessages.length) {
      transcriptLines.push(GROUP_MISSING_TURN);
      continue;
    }
    turnMessages.sort((left, right) => {
      const leftCreated = Date.parse(text(left.created_at)) || 0;
      const rightCreated = Date.parse(text(right.created_at)) || 0;
      if (leftCreated !== rightCreated) return leftCreated - rightCreated;
      return (Number(left.sequence_no) || 0) - (Number(right.sequence_no) || 0);
    });
    for (const message of turnMessages) {
      const isPlayer = text(message.speaker_type) === "user";
      const speakerSnapshot = message.speaker_snapshot && typeof message.speaker_snapshot === "object"
        ? message.speaker_snapshot
        : {};
      const speaker = isPlayer ? "玩家" : (text(speakerSnapshot.name).trim() || "角色");
      if (message.deleted_at) {
        transcriptLines.push(speaker + "：" + GROUP_DELETED_MESSAGE);
        continue;
      }
      const rawContent = text(message.content).trim();
      if (!rawContent) {
        transcriptLines.push(speaker + "：" + GROUP_DELETED_MESSAGE);
        continue;
      }
      const content = ["__GROUP_CONTINUE__", "（請接續目前的故事。）"].includes(rawContent) ? "（玩家要求延續劇情）" : rawContent;
      transcriptLines.push(speaker + "：" + content);
      if (isPlayer) playerMessages.push(content);
    }
  }
  return {
    playerMessages,
    transcript: transcriptLines.join("\n"),
    turnCount: Array.isArray(sourceTurnIds) ? sourceTurnIds.length : 0,
  };
}
