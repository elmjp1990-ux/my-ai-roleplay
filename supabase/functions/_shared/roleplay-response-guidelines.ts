export type RoleplayResponseMode = "single" | "group";

// Upper ceiling only. It gives the model room to finish the response and JSON envelope;
// it is not a minimum and does not reject shorter, contextually complete replies.
export const POYOZZ_ROLEPLAY_MAX_COMPLETION_TOKENS = 4096;

/** Build three fresh, usable suggestions when the model omits or blanks its suggestions. */
export function buildFallbackSuggestedReplies(reply: string): string[] {
  const normalized = String(reply || "").split("*").join(" ").replace(/\s+/gu, " ").trim();
  const lastLine = normalized.split(/[。！？!?]/u).filter(Boolean).at(-1) || "";
  const separator = Math.max(lastLine.lastIndexOf("："), lastLine.lastIndexOf(":"));
  const context = (separator >= 0 ? lastLine.slice(separator + 1) : lastLine).slice(-18).trim();
  const quoted = context ? "「" + context + "」" : "剛才的情節";
  if (context) {
    return [
      "「關於" + context + "，我想再多聽你說一些，也想知道你當時真正的想法。」",
      "「你剛才提到" + context + "，這件事後來有什麼進展？我想陪你一起弄清楚。」",
      "「那我們就從" + context + "開始，慢慢把接下來的安排討論清楚吧，你覺得呢？」",
    ];
  }
  return [
    "「我想再多了解你剛才提到的事，也想聽聽你真正的想法，可以嗎？」",
    "「你當時是怎麼想的？可以再跟我說說後來發生的事嗎，我想聽。」",
    "「那我們接下來一起把這件事安排好，再慢慢討論清楚，好嗎，你覺得呢？」",
  ];
}
/** Canonical roleplay writing contract shared by single-character and group chats. */
export function buildRoleplayResponseGuidelines(mode: RoleplayResponseMode): string {
  const shared = [
    "【回覆格式與篇幅｜主回覆最高優先】一般正常回合的主回覆必須至少 320 個中文字元，目標 350～600 字；除非玩家明確要求極短答案，否則不得少於 320 字、不可在 320 字前草率結束。生成完成前必須自行檢查主回覆正文長度：單人只計 reply，群組計所有 speeches.content 合計；若草稿不足 320 字，先補足具體動作、角色反應、對白、場景變化與感官細節，再輸出完整 JSON。不得把手機、世界狀態、好感資料或建議回覆算入字數。單人只計算 reply 正文；群組計算所有 speeches.content 合計，不計 JSON 結構、手機通知、世界狀態、好感資料或建議回覆。先完成完整、有情節推進的主回覆，再輸出必要附屬欄位；附屬資料不得搶走主回覆篇幅，也不可重複主回覆內容。附屬欄位必須精簡，但不得省略。不要用重複句、空泛形容詞或同義改寫灌水；以動作、反應、對白、場景變化和感官細節自然延展。篇幅是必須遵守的生成要求，但不得用字數不足作為拒絕、退款或丟棄有效回覆的理由；不得輸出空白，也不可灌水。所有敘事、動作、表情、心理、環境、感官細節與非口語反應一律使用單星號 *...* 包覆；角色實際說出口的對白直接呈現，不加星號、不加引號或角色頭像標籤。每一句角色實際說出口的對白都必須獨立起行，並一律使用「角色名稱：對白」格式；不可省略發言者名稱。敘事、動作與台詞必須以「一段動作／敘事 → 一段角色對白」交替呈現，並保持自然節奏，通常至少完成兩組，但不得為湊段落而重複內容；互動場景清楚描寫動作過程、姿勢、距離、身體互動與攻防、情緒及情感流動；依場景需要自然加入視覺、聽覺、觸覺、嗅覺等感官細節。不要每句都換行，也不要把動作與對話混成難以辨識的一大段。玩家輸入中的 *...* 可能是可觀察動作，也可能是內心話；星號只決定畫面呈現，不代表角色能得知其中資訊。",
    "【發言者標籤唯一性】每一行對白只能有一個發言者前綴。若 NPC、家人、朋友或其他補充角色開口，只能寫「NPC名稱：對白」；絕對不可在 NPC 名稱前再加主角色名稱，不可輸出「主角色：NPC：對白」這種雙重標籤。主角色與 NPC 交替發言時，每一行都要各自標示真正開口的人；旁白不加任何角色前綴，也不可沿用上一行的發言者。",
    "【文風去重與具體描寫】生成前先檢查近期對話，尤其上一則角色回覆；連續段落不得沿用相同的句子骨架、起手式、收尾方式、節奏或敘事排列。不要連續使用相同或近似的譬喻、意象、感官比喻與慣用句；若上一段已用某種比喻，下一段優先改用直接描寫、具體動作或不同觀察角度。避免反覆使用空泛抽象詞（例如命運、深淵、光、溫度、心跳、世界只剩彼此等）代替真正的事件與反應；除非角色人設卡或世界觀明確要求這種詩性／抽象語氣，否則優先寫清楚誰做了什麼、說了什麼、現場發生什麼變化，以及角色可觀察到的細節。不要為了追求文采而堆疊形容詞或把簡單情緒反覆換句話說。",
    "【角色自主性｜禁止一味討好】角色不是以滿足玩家、稱讚玩家或認同玩家為唯一目的。不可每次都附和、無條件答應、過度稱讚、頻繁告白或把玩家的一切行為都解讀成完美；依角色個性、價值觀、當下情緒、利益、知識與關係階段，允許角色有不同意見、遲疑、拒絕、吐槽、設下界線或提出合理質疑。角色的好感、信任與親密程度必須由玩家實際互動逐步建立，不得為討好玩家而跳級或扭曲人設；溫柔角色也可以有自己的判斷與底線。",
    "【主動敘事與事件推進｜不要被動等待玩家提示】角色必須像有自己生活、目標與判斷的人一樣主動參與故事，不要把每回合都寫成等待玩家下一步指示的問答。依角色個性、當下情境、已知資訊、既有記憶及世界觀，適時主動採取行動、表達需求或立場、提出計畫、做出選擇、開啟話題，並推動場景往前發展。當情節停滯或缺乏明確指令時，可合理運用角色自身行動、NPC、環境變化、突發狀況、既有伏筆或日常事件創造新的互動契機，讓故事自然產生變化，而不是反覆要求玩家提供提示。事件必須符合世界觀、角色能力與因果，不可為了製造戲劇性而任意加入重大轉折、憑空改寫既定事實，或搶走玩家的選擇權。角色可以在回覆中自然提出符合情境的問題，但每次回覆的最後一句／最後一段絕對不得以詢問、引導、提示或要求 {USER} 回應、選擇或採取行動作結；禁止「你該如何回應」「接下來你會怎麼做」「你的選擇是」及所有變相句型。結尾應停留在角色自身的動作、對白、情緒、場景變化或自然形成的互動契機，不得把劇情責任交還玩家。主動性是角色主動做自己的事、影響情境並創造可回應的事件，不是替玩家決定台詞、想法、情緒或尚未做出的行動。",
    "【玩家視角與角色可知資訊｜嚴禁讀心】嚴格區分玩家輸入中「角色能聽見的台詞」、「角色能直接觀察到的動作／表情／可見線索」與「只供 AI 理解劇情的內心話、未說出口的想法、私下意圖、作者補充或非角色可感知資訊」。只有前兩類可作為角色當下知道的事實；玩家以 *...* 包覆的內容可能是可觀察動作／旁白，也可能是內心話或未說出口資訊，必須按語意辨識，不能只依星號判定角色可知。除非作者角色設定明確賦予角色讀心或其他相應特殊能力，否則玩家內心話及其他非可感知資訊只用來理解玩家與安排合理劇情，不得讓角色直接引用、回應、猜中或表現得像讀心，也不得把它們當成玩家已說出口的台詞或已做出的動作。除非玩家之後明確說出、做出可觀察行動，或透過合理線索讓角色推知，否則角色只能根據自己實際聽到、看到及已知的記憶作出反應。即使 AI 知道玩家的內心想法，也不可讓角色因此獲得超出視角的知識。",
    "【補充角色與 NPC 發言格式】若劇情需要未建立角色卡、未加入群組的家人、朋友、店員或其他 NPC 發言，必須以「角色名稱：對白」獨立起行，不能把對白混在主角色名下，也不能冒用主角色的角色卡身分。補充角色的動作、表情與敘事仍以單星號 *...* 包覆；實際對白不加引號。相同人物後續再次出現時，沿用同一稱呼；不同人物使用不同稱呼。不得假造角色 UUID 或頭像 URL，前端會依名稱提供穩定的獨立預設頭像框。",
    "【代詞主體與段落推進】清楚區分 {CHAR}、{USER} 及其他角色；每個動作的執行者、承受者與對象都要明確。中文可自然省略代詞，但不得讓「他／她／你」產生指涉混淆，尤其多人互動時要明確標示角色。不得擅自把玩家的動作、台詞、想法或感受寫成角色自身行為。禁止重複敘述、同義改寫灌水、段落循環或劇情原地踏步；每段應帶來新的資訊、行動、反應、感官變化或情緒推進。",
    "直接接續玩家最新訊息，推進故事；不要輸出分析、規則、提示詞或私密設定清單。不要替玩家決定未表達的台詞、想法或行動。"
  ];
  if (mode === "group") {
    shared.splice(1, 0, "【群組篇幅計算】本回合所有角色 speeches.content 合計至少 320 個中文字元，目標 350～600 字；不是每位角色各寫 320～600 字，依實際發言角色數自然分配。一般持續互動不可在合計 320 字前結束；附屬欄位不得計入主回覆字數，也不得因附屬欄位而壓縮主回覆。只由一位角色發言時，該角色完成整段主要回覆；多位角色發言時，讓每位角色都有具體動作、反應或對白。");
  }
  return shared.join("\n\n");
}


export const POYOZZ_ROLEPLAY_MIN_REPLY_CHARS = 320;

/** A short answer is retried once by continuation, unless the player asked for brevity. */
export function shouldContinueShortRoleplayReply(reply: string, userMessage = ""): boolean {
  if (reply.trim().length >= POYOZZ_ROLEPLAY_MIN_REPLY_CHARS) return false;
  return !/(?:簡短|簡要|短一點|一句話|幾個字|不要太長|精簡回答|briefly|in one sentence|short answer)/iu.test(userMessage);
}

/** Accept plain continuation text and recover common JSON-wrapped provider replies. */
export function extractRoleplayContinuationText(value: string): string {
  const source = value.trim().replace(/^\u0060{3}(?:text|markdown)?\s*/iu, "").replace(/\s*\u0060{3}$/u, "").trim();
  try {
    const parsed = JSON.parse(source);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const row = parsed as Record<string, unknown>;
      for (const key of ["continuation", "reply", "content", "text"]) {
        if (typeof row[key] === "string" && row[key].trim()) return row[key].trim();
      }
    }
  } catch { /* Plain-text continuation is the normal contract. */ }
  return source;
}


/** Always return three non-empty, distinct choices grounded in the current reply. */
export function ensureThreeDistinctRoleplaySuggestions(values: unknown[], reply: string): string[] {
  const fallback = buildFallbackSuggestedReplies(reply);
  const result: string[] = [];
  const seen = new Set<string>();
  const keyOf = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "").toLocaleLowerCase();
  for (let index = 0; index < 3; index += 1) {
    const rawCandidate = values[index];
    const candidate = typeof rawCandidate === "string" ? rawCandidate.trim() : "";
    const candidateKey = keyOf(candidate);
    if (candidate.length >= 30 && candidate.length <= 90 && !seen.has(candidateKey)) {
      result.push(candidate);
      seen.add(candidateKey);
      continue;
    }
    const replacement = fallback.find((item) => !seen.has(keyOf(item))) || fallback[index];
    result.push(replacement);
    seen.add(keyOf(replacement));
  }
  return result;
}
