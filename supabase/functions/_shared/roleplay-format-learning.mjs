const DEFAULT_FORMAT = "動作、旁白、描述使用單星號 *...* 包覆；角色實際說出口的話使用「角色名稱：說出口的話」，不加星號、不加引號。";

function detectStyle(message) {
  const text = String(message || "");
  const actionIndex = text.search(/(^|[^*])\*(?!\*)[^*\n]+?\*(?!\*)/u);
  const speechIndex = text.search(/(?:^|\n)\s*[^\s:：\n]{1,20}[:：]\s*\S/u);
  return {
    order: actionIndex >= 0 && speechIndex >= 0
      ? actionIndex < speechIndex ? "action-first" : "dialogue-first"
      : "unstructured",
    lineLayout: /\r?\n/u.test(text) ? "separate-lines" : "inline",
    hasSupportedMarkers: actionIndex >= 0 && speechIndex >= 0,
  };
}

function dominant(samples, key, fallback) {
  const counts = new Map();
  for (const sample of samples) {
    if (sample[key] === "unstructured") continue;
    counts.set(sample[key], (counts.get(sample[key]) || 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return ranked[0] && ranked[0][1] >= 2 ? ranked[0][0] : fallback;
}

/**
 * Learn only structural formatting from the latest three live player messages.
 * Keep markers compatible with the existing chat renderer and speaker parser.
 */
export function buildRecentPlayerFormatGuidance(recentPlayerMessages = []) {
  const messages = (Array.isArray(recentPlayerMessages) ? recentPlayerMessages : [])
    .filter((value) => typeof value === "string" && value.trim())
    .slice(-3);
  if (!messages.length) {
    return `【玩家格式學習】目前沒有可用的近期玩家格式樣本。請使用 POYOZZ 預設格式：${DEFAULT_FORMAT} 旁白不加角色名稱。`;
  }

  const samples = messages.map(detectStyle);
  const order = dominant(samples, "order", "action-first");
  const lineLayout = dominant(samples, "lineLayout", "separate-lines");
  const consistentSamples = samples.filter((sample) => sample.hasSupportedMarkers).length;
  const orderText = order === "dialogue-first" ? "先呈現角色對白，再接動作／旁白" : "先呈現動作／旁白，再接角色對白";
  const layoutText = lineLayout === "inline" ? "動作／旁白與對白可在同一段內自然串接" : "動作／旁白與對白分行呈現";
  const confidence = messages.length >= 2
    ? "只有至少兩則近期樣本呈現一致時，才採用該排列與段落習慣；不一致時回到預設節奏。"
    : "目前樣本不足，先使用預設節奏，後續每回合重新檢視最近三則。";
  const markerNote = consistentSamples >= 2
    ? "最近訊息可辨識出玩家常用的星號動作與對白標籤，請沿用相同標記。"
    : "玩家近期標記不夠一致；為確保聊天室正確辨識旁白與發言者，維持單星號旁白及角色名稱標籤的標準格式。";
  return [
    `【玩家最近三則訊息格式學習｜只學格式，不學寫入內容】已分析最近 ${messages.length} 則未刪除玩家訊息（最多三則）。`,
    `本輪回覆節奏：${orderText}；${layoutText}。`,
    markerNote,
    confidence,
    `主回覆標記固定遵守 POYOZZ 相容格式：${DEFAULT_FORMAT} 旁白不加角色名稱。不要輸出無法被聊天室辨識的括號旁白或無發言者標籤的台詞。`,
    "不得複製玩家訊息、不得把玩家的動作／台詞改寫成角色自己的內容，也不得替玩家新增行動、思想或對白。此學習只調整主回覆的排版節奏，不得覆蓋角色人設、資訊邊界、玩家控制權或安全規則。",
  ].join("\n");
}
