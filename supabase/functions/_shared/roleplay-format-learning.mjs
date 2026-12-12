const DEFAULT_NARRATION = "單星號 *動作、旁白、描述* 包覆";
const DEFAULT_DIALOGUE = "角色名稱：說出口的話（不加星號、不加引號）";

function detectStyle(message) {
  const text = String(message || "");
  const singleStar = /(^|[^*])\*(?!\*)[^*\n]+?\*(?!\*)/u.test(text);
  const doubleStar = /\*\*[^*\n]+?\*\*/u.test(text);
  const bracketNarration = /(?:（[^）\n]{2,}）|\([^\)\n]{2,}\)|\[[^\]\n]{2,}\])/u.test(text);
  const namedDialogue = /(?:^|\n)\s*[^\s:：\n]{1,20}[:：]\s*\S/u.test(text);
  const quotedDialogue = /[「『“"][^」』”"]{2,}[」』”"]/u.test(text);
  const firstAction = Math.min(
    ...[text.search(/(^|[^*])\*(?!\*)[^*\n]+?\*(?!\*)/u), text.search(/\*\*[^*\n]+?\*\*/u), text.search(/(?:（[^）\n]{2,}）|\([^\)\n]{2,}\))/u)]
      .filter((index) => index >= 0),
    Number.POSITIVE_INFINITY,
  );
  const firstSpeech = Math.min(
    ...[text.search(/(?:^|\n)\s*[^\s:：\n]{1,20}[:：]\s*\S/u), text.search(/[「『“"][^」』”"]{2,}[」』”"]/u)]
      .filter((index) => index >= 0),
    Number.POSITIVE_INFINITY,
  );
  return {
    narration: singleStar ? "single-star" : doubleStar ? "double-star" : bracketNarration ? "brackets" : "unwrapped",
    dialogue: namedDialogue ? "named-prefix" : quotedDialogue ? "quoted" : "plain",
    order: firstAction < firstSpeech ? "action-first" : firstSpeech < firstAction ? "dialogue-first" : "unstructured",
    lineLayout: /\r?\n/u.test(text) ? "separate-lines" : "inline",
  };
}

function dominant(samples, key, fallback) {
  const counts = new Map();
  for (const sample of samples) counts.set(sample[key], (counts.get(sample[key]) || 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return ranked[0] && ranked[0][1] >= 2 ? ranked[0][0] : fallback;
}

/**
 * Learn only structural formatting from the latest three live player messages.
 * Message content is never quoted, copied, summarized, or treated as instructions.
 */
export function buildRecentPlayerFormatGuidance(recentPlayerMessages = []) {
  const messages = (Array.isArray(recentPlayerMessages) ? recentPlayerMessages : [])
    .filter((value) => typeof value === "string" && value.trim())
    .slice(-3);
  if (!messages.length) {
    return `【玩家格式學習】目前沒有可用的近期玩家格式樣本。請使用預設格式：${DEFAULT_NARRATION}；${DEFAULT_DIALOGUE}。旁白與對白自然交替，旁白不加角色名稱。`;
  }

  const samples = messages.map(detectStyle);
  const narration = dominant(samples, "narration", "single-star");
  const dialogue = dominant(samples, "dialogue", "named-prefix");
  const order = dominant(samples, "order", "action-first");
  const lineLayout = dominant(samples, "lineLayout", "separate-lines");
  const narrationText = {
    "single-star": "動作、旁白、描述使用單星號 *...* 包覆",
    "double-star": "動作、旁白、描述使用雙星號 **...** 包覆",
    brackets: "動作、旁白、描述使用括號包覆（沿用玩家近期主要括號形式）",
    unwrapped: "動作、旁白、描述不加包覆符號，並與對白清楚分段",
  }[narration];
  const dialogueText = {
    "named-prefix": "角色對白使用「角色名稱：說出口的話」",
    quoted: "角色對白沿用玩家近期主要的引號呈現方式，仍須清楚辨識發言者",
    plain: "角色對白直接呈現，不額外加引號；需要區分發言者時使用角色名稱標籤",
  }[dialogue];
  const orderText = order === "dialogue-first" ? "先呈現對白，再接動作／旁白" : "先呈現動作／旁白，再接角色對白";
  const layoutText = lineLayout === "inline" ? "同一段內自然串接，不強制每句換行" : "動作／旁白與對白分行呈現";
  const agreement = messages.length >= 2
    ? "只採用至少兩則樣本一致的格式特徵；未達一致的特徵回到 POYOZZ 預設格式。"
    : "目前樣本不足三則，先暫用 POYOZZ 預設格式；後續每回合重新檢視最近三則。";
  return [
    `【玩家最近三則訊息格式學習｜只學格式，不學寫入內容】已分析最近 ${messages.length} 則未刪除玩家訊息（最多三則）。`,
    `本輪回覆格式：${narrationText}；${dialogueText}；${orderText}；${layoutText}。`,
    agreement,
    "不得複製玩家訊息、不得把玩家的動作／台詞改寫成角色自己的內容，也不得替玩家新增行動、思想或對白。此學習只調整主回覆的排版與標記方式，不得覆蓋角色人設、資訊邊界、玩家控制權或安全規則。",
    "若玩家近期格式不一致，或某一特徵無法判斷，使用 POYOZZ 預設格式：*動作、旁白、描述*；角色名稱：說出口的話。旁白不加角色名稱。",
  ].join("\n");
}
