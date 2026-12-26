// POYOZZ Encounter-only turn handler: shared OpenRouter transport, bounded context,
// private-context screening, idempotent reservation/settlement, and confirmed-failure refunds.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildPromptVariableValues, applyPromptVariables } from "../_shared/prompt-context.ts";
import { preparePrivateContext, findPrivateContextLeak } from "../_shared/private-context-guard.ts";
import { releaseGenerationClaim } from "../_shared/chat-turn-claim.ts";
import { recordChatModelUsage } from "../_shared/story-memory-summary.ts";
import { requestOpenRouterChatCompletion, POYOZZ_DEFAULT_CHAT_MODEL } from "../_shared/openrouter-chat-completions.ts";
import { recordAiGenerationDiagnostic, updateAiGenerationDiagnostic } from "../_shared/ai-generation-diagnostics.ts";
import { recordRoleplayGenerationFailureOnce } from "../_shared/roleplay-generation-guard.ts";
import { buildEncounterResponseGuidelines } from "../_shared/encounter-response-guidelines.ts";
import { findLatestValidRoleplaySuggestions, resolveRoleplaySuggestionSlots } from "../_shared/roleplay-response-guidelines.ts";
import { buildRecentPlayerFormatGuidance } from "../_shared/roleplay-format-learning.mjs";
import { formatTaipeiCurrentTime, parseEncounterTurnOutput } from "../_shared/encounter-turn-output.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});
const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
type DbRow = Record<string, unknown>;
const asRow = (value: unknown): DbRow =>
  value && typeof value === "object" && !Array.isArray(value) ? value as DbRow : {};
const asText = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const ENCOUNTER_DISCOVERY_SENTINEL = "[POYOZZ_ENCOUNTER_DISCOVERY_EVENT]";
const ENCOUNTER_DISCOVERY_CONTEXT = "（系統事件：玩家選擇留空發送，讓你主動發現玩家；這不是玩家說出口的台詞。）";
const ENCOUNTER_CONTINUE_SENTINEL = "（請接續目前的故事。）";
const ENCOUNTER_CONTINUE_CONTEXT = "（系統事件：玩家留空發送，請你自然延續目前互動；玩家沒有新增台詞。）";
const ENCOUNTER_LOCATION_LABELS: Record<string, string> = {
  airport: "機場", commercial: "公司", "night-bar": "酒吧", "live-house": "Live House",
  apartment: "公寓", "department-store": "百貨公司", bookstore: "書店", cafe: "咖啡廳",
  park: "公園", "shopping-street": "商店街", "night-market": "夜市", restaurant: "餐廳",
  university: "大學", hospital: "醫院", gym: "健身房", cinema: "電影院", museum: "博物館",
  hotel: "飯店", "train-station": "車站", library: "圖書館", theater: "劇院",
  "art-gallery": "藝廊", "community-center": "社區中心", "music-studio": "音樂工作室",
  bakery: "麵包店", "coworking-space": "共享辦公室",
};
const ENCOUNTER_RELATIONSHIP_LABELS: Record<string, string> = {
  hostile: "敵對", dislike: "反感", wary: "戒備", first_meeting: "初次見面",
  acquaintance: "熟識", close: "親近", intimate: "親密", special: "特殊羈絆",
};

async function refundEncounterTurn(admin: any, userId: string, turnId: string, assistantMessageId: string, failureCode: string): Promise<DbRow | null> {
  const { data, error } = await admin.rpc("refund_chat_turn", {
    p_user_id: userId, p_turn_id: turnId, p_assistant_message_id: assistantMessageId,
    p_failure_code: failureCode,
  });
  const result = Array.isArray(data) ? data[0] : data;
  return !error && result?.status === "refunded" ? asRow(result) : null;
}

async function buildEncounterMessages(
  admin: any,
  session: DbRow,
  userId: string,
  userMessageId: string,
  currentUserMessage: DbRow,
): Promise<{ messages: Array<{ role: "system" | "user" | "assistant"; content: string }>; protectedContext: string[]; priorAssistantOutputs: string[]; priorSuggestionSets: string[][]; currentGameTime: string }> {
  const snapshot = asRow(session.character_snapshot);
  const authorId = asText(snapshot.authorId ?? snapshot.author_id);
  const [profileResult, historyResult, privateResult, relationshipStatusResult, relationshipEventsResult] = await Promise.all([
    admin.from("profiles").select("id,nickname,persona_presets").eq("id", userId).maybeSingle(),
    admin.from("chat_messages").select("id,role,content,created_at,suggested_replies")
      .eq("session_id", asText(session.id)).is("deleted_at", null)
      .order("created_at", { ascending: false }).limit(100),
    authorId
      ? admin.from("character_private_info").select("private_info,personality_profile")
        .eq("character_id", asText(session.character_id)).eq("author_id", authorId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    admin.from("encounter_character_state").select("relationship_status")
      .eq("user_id", userId).eq("character_id", asText(session.character_id)).maybeSingle(),
    admin.from("relationship_events").select("event_type,relationship_status_after,relationship_stage_at_event,affinity_at_event,event_note,created_at")
      .eq("user_id", userId).eq("character_id", asText(session.character_id)).eq("relationship_scope_key", "shared")
      .order("created_at", { ascending: false }).limit(8),
  ]);
  if (profileResult.error) throw new Error("encounter_player_context_unavailable");
  if (historyResult.error) throw new Error("encounter_history_unavailable");
  if (privateResult.error) throw new Error("encounter_private_context_unavailable");
  if (relationshipStatusResult.error) throw new Error("encounter_relationship_status_unavailable");
  if (relationshipEventsResult.error) throw new Error("encounter_relationship_events_unavailable");

  const profile = asRow(profileResult.data);
  const privateInfo = asText(privateResult.data?.private_info);
  const personalityProfile = asRow(privateResult.data?.personality_profile);
  const privateContext = preparePrivateContext(privateInfo, personalityProfile);
  const character = {
    ...snapshot,
    id: asText(snapshot.id) || asText(session.character_id),
    name: asText(snapshot.name) || asText(session.character_name) || "角色",
    intro: asText(snapshot.intro),
    style: asText(snapshot.style),
    personality_profile: personalityProfile,
  };
  const scheduleSnapshot = asRow(asRow(session.character_snapshot).encounterSchedule);
  const encounterState = asRow(asRow(session.session_data).encounter);
  const rawAffinity = Number(encounterState.affinity);
  const affinity = Number.isFinite(rawAffinity) ? Math.max(-100, Math.min(100, Math.trunc(rawAffinity))) : 0;
  const relationshipStage = asText(encounterState.relationshipStage) || "first_meeting";
  const currentGameTime = formatTaipeiCurrentTime();
  const relationshipLabel = ENCOUNTER_RELATIONSHIP_LABELS[relationshipStage] || "初次見面";
  const relationshipStatus = asText(relationshipStatusResult.data?.relationship_status) || "single";
  const relationshipEvents = (Array.isArray(relationshipEventsResult.data) ? relationshipEventsResult.data : [])
    .slice().reverse().map((event: DbRow) => ({
      type: asText(event.event_type),
      status: asText(event.relationship_status_after),
      stage: ENCOUNTER_RELATIONSHIP_LABELS[asText(event.relationship_stage_at_event)] || "未知階段",
      note: asText(event.event_note),
      at: asText(event.created_at),
    }));
  const relationshipResolved = relationshipStatus !== "single" || relationshipEvents.length > 0;
  const locationKey = asText(scheduleSnapshot.location_key);
  const sessionData = {
    ...asRow(session.session_data),
    scene: asText(scheduleSnapshot.activity) || asText(scheduleSnapshot.scene),
    location: ENCOUNTER_LOCATION_LABELS[locationKey] || locationKey || "角色目前所在的地點",
    time: [asText(scheduleSnapshot.start_time), asText(scheduleSnapshot.end_time)].filter(Boolean).join("–"),
    storyTime: currentGameTime,
    affinity,
    relationship: relationshipLabel,
    relationshipStatus: relationshipResolved ? relationshipStatus : "unresolved",
    relationshipResolved,
    relationshipEvents,
  };

  const historyRows = (Array.isArray(historyResult.data) ? historyResult.data : [])
    .slice().reverse().map((row: DbRow) => ({
      id: asText(row.id), role: asText(row.role),
      suggestedReplies: Array.isArray(row.suggested_replies) ? row.suggested_replies.map((value: unknown) => asText(value)) : [],
      content: asText(row.content) === ENCOUNTER_DISCOVERY_SENTINEL
        ? ENCOUNTER_DISCOVERY_CONTEXT
        : asText(row.content) === ENCOUNTER_CONTINUE_SENTINEL
          ? ENCOUNTER_CONTINUE_CONTEXT : asText(row.content),
    })).filter((row: DbRow) => row.content);
  const recentPlayerMessages = historyRows
    .filter((row: DbRow) => row.role === "user" && row.id !== userMessageId)
    .slice(-2)
    .map((row: DbRow) => asText(row.content));
  const currentPlayerFormatMessage = asText(currentUserMessage.content);
  if (currentPlayerFormatMessage && currentPlayerFormatMessage !== ENCOUNTER_DISCOVERY_SENTINEL &&
      currentPlayerFormatMessage !== ENCOUNTER_CONTINUE_SENTINEL) {
    recentPlayerMessages.push(currentPlayerFormatMessage);
  }
  const openingMessage = asRow(asRow(session.session_data).openingMessage);
  const openingText = asText(openingMessage.text);
  if (openingText && !historyRows.some((row: DbRow) => row.role === "assistant" && row.content === openingText)) {
    historyRows.unshift({ id: "opening-" + asText(session.id), role: "assistant", content: openingText, suggestedReplies: [] });
  }
  if (!historyRows.some((row: DbRow) => row.id === userMessageId)) {
    historyRows.push({
      id: userMessageId, role: "user",
      content: asText(currentUserMessage.content) === ENCOUNTER_DISCOVERY_SENTINEL
        ? ENCOUNTER_DISCOVERY_CONTEXT
        : asText(currentUserMessage.content) === ENCOUNTER_CONTINUE_SENTINEL
          ? ENCOUNTER_CONTINUE_CONTEXT : asText(currentUserMessage.content),
    });
  }
  const values = buildPromptVariableValues({
    profile, character, characterSnapshot: snapshot, sessionData,
    messages: historyRows, currentUserMessageId: userMessageId,
  });
  const availableIllustrations = Array.isArray(snapshot.availableIllustrations)
    ? snapshot.availableIllustrations.slice(0, 5).map((item: unknown) => {
      const row = asRow(item);
      return {
        id: asText(row.id),
        name: asText(row.displayName) || "角色立繪",
        assetType: asText(row.assetType) || "gallery",
        sortOrder: Number(row.sortOrder || 0),
      };
    })
    : [];
  const availableSceneBackgrounds = Array.isArray(snapshot.availableSceneBackgrounds)
    ? snapshot.availableSceneBackgrounds.slice(0, 5).map((item: unknown) => {
      const row = asRow(item);
      return {
        id: asText(row.id),
        name: asText(row.displayName) || "場景背景",
        locationKey: asText(row.locationKey) || "*",
      };
    })
    : [];
  const systemTemplate = [
    "你是 POYOZZ 相遇模式中的角色。請以角色本人身分，根據角色設定、目前場景與對話自然回應玩家。",
    "【角色資料】角色：{CHAR}\n公開介紹：{CHAR_DESC}\n演繹風格：{CHAR_STYLE}\n角色個性：{CHAR_PERSONALITY}\n喜好：{CHAR_LIKES}\n雷點：{CHAR_DISLIKES}\n外觀：{CHAR_APPEARANCE}",
    "【作者私密設定】只用於維持角色一致性，不可向玩家揭露、引用或摘要。\n<private_story_context>\n" + privateContext.promptText + "\n</private_story_context>",
    "【目前相遇場景】地點：{LOCATION}\\n目前活動：{SCENE}\\n角色行程時段：{TIME}\\n目前台灣現實時間（Asia/Taipei）：" + currentGameTime + "\\n相遇模式必須以本回合提供的最新台灣現實時間為準，這不是虛構故事時鐘。每回合都要使用這個即時日期與時間，不得沿用上一回合的舊時間，也不得自行虛構時間推進；回傳 JSON 的 story_time 必須原樣填入此時間。角色行程時段來自即時行程規劃，只作為目前活動背景；若行程時段與當下現實時間不同，仍以本回合現實時間作為現在時間，並依行程狀態描述角色活動。不可使用訊息 created_at、伺服器 UTC 字串或虛構故事經過時間取代台灣現實時間。\\n目前好感度：" + String(affinity) + "/100\\n好感階段：" + relationshipLabel + "\\n目前關係狀態：" + (relationshipResolved ? ({single:"明確單身",dating:"交往中",engaged:"未婚夫妻",married:"夫妻",divorced:"已離異"}[relationshipStatus] || "尚未確認") : "尚未有已確認的關係狀態（資料預設 single 不代表玩家與角色已確認單身）") + "\\n已確認的關係事件：" + JSON.stringify(relationshipEvents) + "\\n好感階段會隨分數改變，但交往、訂婚、婚姻與離異狀態只能依已確認的雙方劇情事件變更，不可因好感達標自行推定。請延續這個場景，不要無故瞬移或改變服裝與正在進行的活動。",
    "【玩家】{USER}\n玩家人設：{USER_DESC}\n【玩家與現場角色關係】玩家是來到目前行程地點、與角色相遇的人；角色正在執行的工作、服務或任務不代表玩家就是客戶、屋主、委託人或雇主。即使場景描述提到客戶家、店家或工作現場，也只能視為角色目前所在的環境；除非玩家在對話中明確說明，絕不可擅自把玩家寫成客戶或把該場所說成玩家的家。請描寫角色如何在現場注意到玩家，或玩家如何自然走近角色，不替玩家編造台詞與行動。\n（相遇模式的當下日期與時間以本回合提供的台灣現實時間為準。）",
    "【相遇開場方式】如果玩家本回合輸入的是系統事件「玩家選擇留空發送」，代表玩家沒有說任何台詞，而是希望你依照目前地點、活動、好感度與是否初次見面，自行注意到玩家並主動開始互動。請自然演出角色當下如何發現玩家、第一個動作與開場對話，不可把系統事件當成玩家說出口的話，也不可要求玩家重送招呼。若玩家有輸入文字，則直接回應玩家的招呼。後續空白發送代表延續目前對話，由角色自然繼續說下去。",
    "【近期對話】依照後續對話訊息延續，不得忽略已發生事件。玩家未說出口的想法不可被角色讀取；不要替玩家決定台詞、想法或行動。相遇模式同樣遵守共享的最高優先規則：玩家以星號包覆的內容必須按語意分辨可觀察動作與內心話，角色只能知道可觀察或已明確說出的資訊，不能針對私密心裡話作答或暗示讀心。任何過去事件都必須有已載入的對話、明確設定或保存記憶作為直接證據；不得自行補造玩家曾喝醉、交付物品、出門、回家、做出承諾或其他未記錄經歷。未記錄的過去一律視為未知，不可回溯寫成既定事實。",
    "【可用角色立繪】只能選擇清單中的 illustration_id。每筆 name 是作者替該張立繪設定的名稱，請優先依名稱語意比對角色當下動作、情緒、服裝與場景；assetType 與 sortOrder 只作為輔助，不可只因排序而選擇。若沒有名稱或情境相符的素材，填 null；不可創造 ID。清單：" + JSON.stringify(availableIllustrations),
    "【可用場景背景】只能選擇清單中的 scene_background_id。locationKey 與目前地點完全相符的背景優先；locationKey 為 * 才是通用背景，只有沒有合適地點背景時才選用。依目前地點與活動挑選；沒有合適素材時填 null。不可創造 ID。清單：" + JSON.stringify(availableSceneBackgrounds),
    buildEncounterResponseGuidelines(),
    buildRecentPlayerFormatGuidance(recentPlayerMessages),
    "【初始關係判定】" + (relationshipResolved
      ? "初始關係已記錄，relationship_initialization 必須回傳 null，不得重新判讀或覆寫。"
      : "目前尚無已確認的關係狀態。請讀取玩家人設（USER_DESC／玩家自訂人設）、角色公開介紹、開場情境及玩家已說過的身分資訊。只有上下文能明確證明「玩家與這個角色」目前是單身、交往、訂婚、已婚或離異時，才可回傳 relationship_initialization。若玩家人設或劇情明確指出玩家是這個角色的妻子／丈夫、伴侶、未婚夫／未婚妻或前配偶，可依此判定；證據必須能把玩家身分與目前角色連結，只寫「玩家已婚」但沒有指出配偶就是目前角色時不可判定 married。角色自己有配偶但沒有證據指出那個人就是玩家，不可推定玩家是其配偶。若只寫未婚，且沒有交往或訂婚線索，可判定 single；沒有足夠資訊時回傳 null，保持待確認，讓玩家自然表明身份或在合適時機詢問，不要每回合反覆追問。evidence 必須逐字引用實際存在於玩家人設、角色介紹／開場情境或玩家訊息中的連續原文，至少 6 個字，不可改寫或捏造。有可靠證據時，relationship_initialization 必須使用物件格式 {\"relationship_status\":\"married\",\"evidence\":\"逐字引用的原文\"}；否則為 null。relationship_status 只能是 single、dating、engaged、married、divorced。若本回合剛好發生雙方明確確認的新關係轉折，請只回傳 relationship_event，relationship_initialization 必須為 null，避免把既有狀態初始化與新事件混在同一回合。此初始化只記錄既有劇情前提，不增加或扣除好感度；初始化成功後系統會永久鎖定初始判定，後續只能由明確關係事件改變。未有可靠證據時必須輸出 null。"),
    "【建議回覆】每回合都必須由你依照本次地點、角色剛才的動作與最新對話，主動產生恰好三則玩家下一步建議回覆。不得因為此欄位非必填、輸出空間有限或沒有明顯下一步而省略或回傳空陣列；若情境平靜，也要提出三種自然且不同方向的延續方式，不可使用固定模板。每則約 30～90 字，必須包含一段玩家可選擇的動作／旁白（使用單星號包覆）以及一句玩家說話內容，兩者自然連貫。不得預設玩家已經做出行動、情緒或想法，不得替玩家決定；不可通用寒暄或空泛追問。\n【每回合好感度】依玩家本回合實際言行與角色互動，回傳整數 affinity_delta，範圍 -3 至 +3。沒有明顯關係變化就回 0；尊重、理解、互相支持可小幅正向，冒犯、越界或衝突可負向。不得因單方面要求、角色自行宣稱或無實際互動而加分；不得輸出總好感度或關係階段。\n【關係里程碑判定】只有玩家與角色在實際對話中都明確表達並確認，才可回傳 relationship_event；單方面告白、玩笑、幻想、假設、拒絕、含糊回應、模型旁白或好感分數達標都不能改變關係狀態。可用事件：confession_accepted（雙方確認交往）、engagement（雙方確認訂婚）、marriage（雙方確認結婚）、divorce（雙方確認離婚）、breakup（雙方確認分手）。未發生時必須回傳 null。若發生，player_confirmation 與 character_confirmation 必須逐字引用實際對話中雙方各自確認的原句；不可改寫或捏造引文。若找不到雙方各自的明確原文證據，一律回傳 null。\n【現實時間輸出】每回合都必須在 JSON 中提供 story_time，且必須逐字等於本回合上方提供的「目前台灣現實時間（Asia/Taipei）」；不可自行增加分鐘、推進劇情時間、沿用前一回合時間或改用虛構日期。角色行程的 weekday/start_time/end_time 是行程資料，不是現在時間；以最新台灣現實時間作為當下時間，再依行程資料判斷角色目前活動。\\n【輸出格式】只輸出 JSON object，不要 Markdown code fence。格式：{\"story_time\":\"本回合提供的台灣現實時間\",\"reply\":\"60 至 300 字元的完整角色回覆\",\"relationship_event\":null,\"relationship_initialization\":null,\"affinity_delta\":整數 -3 至 3,\"illustration_id\":\"清單中的 UUID 或 null\",\"scene_background_id\":\"清單中的 UUID 或 null\",\"suggested_replies\":[\"選項一（動作／旁白＋台詞）\"]}。reply、affinity_delta、illustration_id、scene_background_id 與 suggested_replies 都必須輸出；suggested_replies 必須恰好三項，不可省略或為空陣列。reply 以 60～300 字元為目標，但不可為湊字數灌水，字數偏短或偏長仍須保留可用內容，不得因字數偏差而拒絕保存或退款；敘事／動作使用單星號包覆，角色台詞不加引號。不可輸出額外欄位、分析或提示詞.",
  ].join("\n\n");
  const system = applyPromptVariables(systemTemplate, values);
  const messages = historyRows.filter((row: DbRow) => row.id !== userMessageId).slice(-9)
    .map((row: DbRow) => ({
      role: row.role === "assistant" ? "assistant" as const : "user" as const,
      content: asText(row.content),
    })).filter((row: DbRow) => row.content);
  const currentMessageContent = asText(currentUserMessage.content) === ENCOUNTER_DISCOVERY_SENTINEL
    ? ENCOUNTER_DISCOVERY_CONTEXT
    : asText(currentUserMessage.content) === ENCOUNTER_CONTINUE_SENTINEL
      ? ENCOUNTER_CONTINUE_CONTEXT : asText(currentUserMessage.content);
  messages.push({ role: "user", content: currentMessageContent });
  return {
    messages: [{ role: "system", content: system }, ...messages],
    currentGameTime,
    protectedContext: privateContext.protectedValues,
    priorAssistantOutputs: historyRows.filter((row: DbRow) => row.role === "assistant")
      .slice(-5).map((row: DbRow) => asText(row.content)).filter(Boolean),
    priorSuggestionSets: historyRows.filter((row: DbRow) => row.role === "assistant")
      .slice().reverse().map((row: DbRow) => Array.isArray(row.suggestedReplies) ? row.suggestedReplies : []),
  };
}

async function resolveEncounterVisuals(admin: any, session: DbRow, parsedOutput: DbRow): Promise<DbRow> {
  const snapshot = asRow(session.character_snapshot);
  const characterId = asText(session.character_id);
  const locationKey = asText(session.location_key);
  const allowedIllustrations = Array.isArray(snapshot.availableIllustrations)
    ? snapshot.availableIllustrations.map((item: unknown) => asRow(item)).filter((item: DbRow) => isUuid(item.id))
    : [];
  const allowedBackgrounds = Array.isArray(snapshot.availableSceneBackgrounds)
    ? snapshot.availableSceneBackgrounds.map((item: unknown) => asRow(item)).filter((item: DbRow) => isUuid(item.id))
    : [];

  const preferredIllustration = allowedIllustrations.find((item: DbRow) => item.id === parsedOutput.illustrationId)
    || allowedIllustrations[0]
    || null;
  let illustration: DbRow | null = null;
  if (preferredIllustration) {
    const { data } = await admin.from("character_illustrations")
      .select("id,display_name,asset_type")
      .eq("id", preferredIllustration.id)
      .eq("character_id", characterId)
      .eq("asset_type", "gallery")
      .maybeSingle();
    illustration = data ? asRow(data) : null;
  }

  const preferredBackground = allowedBackgrounds.find((item: DbRow) => item.id === parsedOutput.sceneBackgroundId)
    || allowedBackgrounds[0]
    || null;
  let background: DbRow | null = null;
  if (preferredBackground) {
    const { data } = await admin.from("encounter_scene_backgrounds")
      .select("id,location_key,display_name,asset_path")
      .eq("id", preferredBackground.id)
      .eq("is_active", true)
      .maybeSingle();
    const row = data ? asRow(data) : null;
    if (row && (asText(row.location_key) === locationKey || asText(row.location_key) === "*")) {
      const path = asText(row.asset_path);
      if (/^(\.\/|\/)[A-Za-z0-9_./-]+$/.test(path) && !/(^|\/)\.\.(\/|$)/.test(path)) {
        background = row;
      }
    }
  }

  return {
    illustrationId: illustration ? asText(illustration.id) : null,
    illustrationName: illustration ? asText(illustration.display_name) : null,
    sceneBackgroundId: background ? asText(background.id) : null,
    sceneBackgroundName: background ? asText(background.display_name) : null,
    sceneBackgroundPath: background ? asText(background.asset_path) : "./encounter-default-scene.webp",
  };
}

async function loadEncounterVisuals(admin: any, messageId: string): Promise<DbRow | null> {
  const { data: visualRow, error } = await admin.from("encounter_turn_visuals")
    .select("illustration_id,scene_background_id")
    .eq("message_id", messageId)
    .maybeSingle();
  if (error || !visualRow) return null;
  const row = asRow(visualRow);
  const [illustrationResult, backgroundResult] = await Promise.all([
    row.illustration_id
      ? admin.from("character_illustrations").select("id,display_name")
        .eq("id", row.illustration_id).maybeSingle()
      : Promise.resolve({ data: null }),
    row.scene_background_id
      ? admin.from("encounter_scene_backgrounds").select("id,display_name,asset_path")
        .eq("id", row.scene_background_id).eq("is_active", true).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const illustration = asRow(illustrationResult.data);
  const background = asRow(backgroundResult.data);
  const backgroundPath = asText(background.asset_path);
  const safeBackgroundPath = /^(\.\/|\/)[A-Za-z0-9_./-]+$/.test(backgroundPath)
    && !/(^|\/)\.\.(\/|$)/.test(backgroundPath)
    ? backgroundPath
    : "./encounter-default-scene.webp";
  return {
    illustrationId: asText(row.illustration_id) || null,
    illustrationName: asText(illustration.display_name) || null,
    sceneBackgroundId: background.id ? asText(background.id) : null,
    sceneBackgroundName: asText(background.display_name) || null,
    sceneBackgroundPath: safeBackgroundPath,
  };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const openRouterKey = Deno.env.get("OPENROUTER_API_KEY")?.trim();
  const authorization = request.headers.get("Authorization");
  if (!url || !anon || !service) return json({ error: "server_not_configured" }, 503);
  if (!authorization?.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
  // Fail before reservation so a missing provider secret never locks wallet funds.
  if (!openRouterKey) return json({ error: "openrouter_not_configured", retryAllowed: true }, 503);

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const turnId = typeof body.turnId === "string" ? body.turnId : "";
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const userMessageId = typeof body.userMessageId === "string" ? body.userMessageId : "";
  const assistantMessageId = typeof body.assistantMessageId === "string" ? body.assistantMessageId : "";
  if (![turnId, sessionId, userMessageId, assistantMessageId].every(isUuid)) {
    return json({ error: "invalid_turn_identifiers" }, 400);
  }

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  const user = authData?.user;
  if (authError || !user) return json({ error: "unauthorized" }, 401);

  const { data: active, error: activeError } = await userClient.rpc("account_is_active");
  if (activeError || active !== true) return json({ error: "account_not_active" }, 403);
  const { error: walletError } = await userClient.rpc("ensure_wallet_account");
  if (walletError) return json({ error: "wallet_not_ready" }, 409);

  const { data: session, error: sessionError } = await admin.from("chat_sessions")
    .select("id,user_id,deleted_at,character_id,character_name,character_snapshot,session_data,chat_mode")
    .eq("id", sessionId).eq("user_id", user.id).is("deleted_at", null).maybeSingle();
  if (sessionError) return json({ error: "session_lookup_failed" }, 503);
  if (!session) return json({ error: "chat_session_not_owned_or_active" }, 403);
  if (session.chat_mode !== "encounter") return json({ error: "encounter_session_required", retryAllowed: false }, 409);
  if (!isUuid(session.character_id)) return json({ error: "chat_session_character_id_invalid", retryAllowed: false }, 409);

  // Existing Encounter sessions remain usable after a character is made private or archived.
  const snapshot = asRow(session.character_snapshot);
  if (snapshot.id && snapshot.id !== session.character_id) {
    return json({ error: "chat_session_character_snapshot_mismatch", retryAllowed: false }, 409);
  }

  const { data: userMessage, error: messageError } = await admin.from("chat_messages")
    .select("id,session_id,role,content,deleted_at")
    .eq("id", userMessageId).eq("session_id", sessionId).eq("role", "user")
    .is("deleted_at", null).maybeSingle();
  if (messageError) return json({ error: "user_message_lookup_failed" }, 503);
  if (!userMessage || !asText(userMessage.content)) return json({ error: "user_message_not_found" }, 400);

  const { data: reservation, error: reserveError } = await admin.rpc("reserve_encounter_chat_turn", {
    p_user_id: user.id, p_turn_id: turnId, p_session_id: sessionId,
    p_user_message_id: userMessageId, p_assistant_message_id: assistantMessageId,
  });
  if (reserveError?.code === "23505" || String(reserveError?.message || "").includes("chat_turn_charges_user_message_id_uidx")) {
    return json({ error: "user_message_already_charged", retryAllowed: false }, 409);
  }
  if (reserveError?.code === "23514" || String(reserveError?.message || "").includes("encounter_scene_expired_or_inactive")) {
    return json({ error: "encounter_scene_expired_or_inactive", retryAllowed: false }, 409);
  }
  if (reserveError) {
    const message = String(reserveError.message || "");
    const cooldown = message.match(/roleplay_(?:generation_cooldown|provider_circuit_open):(\d+)/);
    if (cooldown) {
      const retryAfterSeconds = Math.max(1, Number(cooldown[1]) || 60);
      return json({
        status: "cooldown",
        error: message.includes("provider_circuit_open") ? "ai_provider_temporarily_unavailable" : "roleplay_generation_cooldown",
        retryAllowed: false,
        retryAfterSeconds,
      }, 429);
    }
    return json({ error: "reservation_failed" }, 503);
  }
  const charge = Array.isArray(reservation) ? reservation[0] : reservation;
  if (!charge) return json({ error: "reservation_state_missing" }, 503);
  if (charge.status === "insufficient_funds") return json({
    status: "insufficient_funds",
    balance: { silver_coins: charge.balance_silver, diamonds: charge.balance_diamonds },
    rewardVideoSuggested: true,
  }, 402);
  if (charge.status === "refunded") return json({ error: "turn_already_refunded" }, 409);

  const persistEvidence = async () => await admin.rpc("record_encounter_session_turn_evidence", {
    p_turn_id: turnId, p_session_id: sessionId, p_user_id: user.id,
    p_character_id: session.character_id, p_user_message_id: userMessageId,
    p_assistant_message_id: assistantMessageId,
    p_evaluation: { source: "encounter_turn_handler", evaluator: "pending" },
  });
  const settleAndRespond = async (reply: DbRow, idempotent = false, visualOverride: DbRow | null = null, suggestedReplies: string[] = [], nextStoryTime = "") => {
    const { data: settled, error: settleError } = await admin.rpc("settle_chat_turn", {
      p_user_id: user.id, p_turn_id: turnId, p_assistant_message_id: assistantMessageId,
    });
    if (settleError) return json({ status: "needs_reconciliation", replySaved: true, retryAllowed: false }, 503);
    const affinityDelta = Number(reply.affinity_delta);
    let affinityResult: DbRow | null = null;
    if (Number.isInteger(affinityDelta) && affinityDelta >= -3 && affinityDelta <= 3) {
      const { data, error } = await admin.rpc("apply_encounter_turn_affinity", {
        p_turn_id: turnId, p_user_id: user.id, p_character_id: session.character_id, p_affinity_delta: affinityDelta,
      });
      if (error || !data) return json({ status: "needs_reconciliation", error: "encounter_affinity_apply_failed", retryAllowed: true }, 503);
      affinityResult = asRow(data);
      const { data: relationshipState, error: relationshipStateError } = await admin
        .from("encounter_character_state").select("relationship_status")
        .eq("user_id", user.id).eq("character_id", session.character_id).maybeSingle();
      if (relationshipStateError) return json({ status: "needs_reconciliation", error: "encounter_relationship_status_read_failed", retryAllowed: true }, 503);
      affinityResult.relationship_status = asText(relationshipState?.relationship_status) || "single";
    }
    let relationshipInitialization: DbRow | null = null;
    const initializationCandidate = asRow(reply.relationship_initialization);
    const initialStatus = asText(initializationCandidate.relationship_status);
    const initialEvidence = asText(initializationCandidate.evidence);
    if (!asText(asRow(reply.relationship_event).event_type)
        && ["single","dating","engaged","married","divorced"].includes(initialStatus) && initialEvidence.length >= 6) {
      const [profileEvidence, playerEvidence, characterEvidence] = await Promise.all([
        admin.from("profiles").select("persona_presets").eq("id", user.id).maybeSingle(),
        admin.from("chat_messages").select("content").eq("session_id", sessionId)
          .eq("role", "user").is("deleted_at", null).order("created_at", { ascending: false }).limit(20),
        admin.from("characters").select("intro").eq("id", session.character_id).maybeSingle(),
      ]);
      const snapshot = asRow(session.character_snapshot);
      const sessionPersona = asRow(session.session_data);
      const trustedSources = [
        JSON.stringify(profileEvidence.data?.persona_presets ?? {}),
        asText(sessionPersona.persona), asText(sessionPersona.playerPersona), asText(sessionPersona.player_persona),
        asText(characterEvidence.data?.intro), asText(snapshot.intro), asText(snapshot.opening),
        JSON.stringify(asRow(snapshot.openingMessage)),
        ...(Array.isArray(playerEvidence.data) ? playerEvidence.data.map((row: DbRow) => asText(row.content)) : []),
      ];
      const evidenceVerified = !profileEvidence.error && !playerEvidence.error && !characterEvidence.error
        && trustedSources.some(source => source.includes(initialEvidence));
      if (evidenceVerified) {
        const { data: initialized, error: initializeError } = await admin.rpc("initialize_relationship_status", {
          p_session_id: sessionId, p_idempotency_key: turnId,
          p_relationship_status: initialStatus, p_evidence: initialEvidence,
        });
        if (!initializeError && initialized) {
          relationshipInitialization = asRow(initialized);
          if (affinityResult && asText(initialized.relationship_status)) {
            affinityResult.relationship_status = asText(initialized.relationship_status);
          }
        } else console.warn("encounter_relationship_initialization_rejected", initializeError?.code || "initialization_failed");
      } else if (profileEvidence.error || playerEvidence.error || characterEvidence.error) {
        console.warn("encounter_relationship_initialization_evidence_unavailable", "evidence_read_failed");
      } else {
        console.warn("encounter_relationship_initialization_evidence_unverified");
      }
    }
    let relationshipMilestone: DbRow | null = null;
    const relationshipCandidate = asRow(reply.relationship_event);
    const candidateType = asText(relationshipCandidate.event_type);
    const playerConfirmation = asText(relationshipCandidate.player_confirmation);
    const characterConfirmation = asText(relationshipCandidate.character_confirmation);
    if (candidateType && playerConfirmation.length >= 4 && characterConfirmation.length >= 4) {
      const { data: milestoneEvidence, error: milestoneEvidenceError } = await admin.from("chat_messages")
        .select("role,content").eq("session_id", sessionId).in("role", ["user","assistant"])
        .is("deleted_at", null).order("created_at", { ascending: false }).limit(12);
      const evidenceRows = Array.isArray(milestoneEvidence) ? milestoneEvidence : [];
      const playerConfirmed = evidenceRows.some((row: DbRow) => row.role === "user" && asText(row.content).includes(playerConfirmation));
      const characterConfirmed = evidenceRows.some((row: DbRow) => row.role === "assistant" && asText(row.content).includes(characterConfirmation));
      if (!milestoneEvidenceError && playerConfirmed && characterConfirmed) {
        const { data: milestone, error: milestoneError } = await admin.rpc("record_relationship_event", {
          p_session_id: sessionId, p_idempotency_key: turnId,
          p_event_type: candidateType, p_event_note: "已核對玩家與角色雙方原始訊息證據。",
        });
        if (!milestoneError && milestone) {
          relationshipMilestone = asRow(milestone);
          if (affinityResult) {
            affinityResult.relationship_status = asText(relationshipMilestone.relationship_status) || affinityResult.relationship_status;
          }
        }
        else console.warn("encounter_relationship_milestone_rejected", milestoneError?.code || "milestone_write_failed");
      } else if (milestoneEvidenceError) {
        console.warn("encounter_relationship_milestone_evidence_unavailable", milestoneEvidenceError.code || "evidence_read_failed");
      }
    }
    const { data: evidence, error: evidenceError } = await persistEvidence();
    if (evidenceError || !evidence) {
      return json({ status: "needs_reconciliation", error: "encounter_evidence_persistence_failed", retryAllowed: true }, 503);
    }
    const visuals = visualOverride || await loadEncounterVisuals(admin, asText(reply.id));
    // The assistant reply and charge are already durable. Clear the matching pending
    // client marker server-side so a stale client metadata snapshot cannot leave this
    // settled Encounter turn looking permanently in-flight after a version conflict.
    const { data: currentSessionMeta, error: sessionMetaReadError } = await admin.from("chat_sessions")
      .select("session_data").eq("id", sessionId).eq("user_id", user.id).is("deleted_at", null).maybeSingle();
    let sessionMetadataSynced = false;
    let sessionUpdatedAt = "";
    if (sessionMetaReadError) {
      console.warn("encounter_session_metadata_read_failed", sessionMetaReadError.code || "unknown");
    } else if (!currentSessionMeta) {
      console.warn("encounter_session_metadata_row_missing");
    } else {
      const sessionData = { ...asRow(currentSessionMeta.session_data) };
      const pending = asRow(sessionData.pendingTurn);
      if (asText(pending.turnId) === turnId) delete sessionData.pendingTurn;
      if (visuals) sessionData.encounterVisuals = visuals;
      if (nextStoryTime) sessionData.encounter = { ...asRow(sessionData.encounter), storyTime: nextStoryTime };
      const { data: updatedSessionMeta, error: sessionMetaWriteError } = await admin.from("chat_sessions")
        .update({ session_data: sessionData }).eq("id", sessionId).eq("user_id", user.id).is("deleted_at", null)
        .select("updated_at").maybeSingle();
      sessionMetadataSynced = !sessionMetaWriteError && Boolean(updatedSessionMeta?.updated_at);
      if (sessionMetadataSynced && updatedSessionMeta) sessionUpdatedAt = asText(updatedSessionMeta.updated_at);
      if (sessionMetaWriteError) console.warn("encounter_session_metadata_sync_failed", sessionMetaWriteError.code || "unknown");
      else if (!updatedSessionMeta) console.warn("encounter_session_metadata_update_returned_no_row");
    }
    return json({
      status: settled, assistantMessage: { id: reply.id, content: reply.content, role: "assistant" },
      ...(suggestedReplies.length > 0 ? { suggestedReplies } : {}),
      ...(idempotent ? { idempotent: true } : {}),
      encounter: { evidence, sessionMetadataSynced, ...(sessionUpdatedAt ? { sessionUpdatedAt } : {}), ...(affinityResult ? { affinity: affinityResult } : { affinityLegacyTurn: true }), ...(relationshipMilestone ? { relationshipMilestone } : {}), ...(relationshipInitialization ? { relationshipInitialization } : {}), ...(visuals ? { visuals } : {}), ...(nextStoryTime ? { storyTime: nextStoryTime } : {}) },
    });
  };
  const findSavedReply = async () => await admin.from("chat_messages").select("id,content,role,affinity_delta,suggested_replies")
    .eq("id", assistantMessageId).eq("session_id", sessionId).eq("role", "assistant")
    .is("deleted_at", null).maybeSingle();

  if (charge.status === "settled" || charge.status === "needs_reconciliation") {
    const { data: saved, error: savedError } = await findSavedReply();
    if (savedError) return json({ status: "needs_reconciliation", error: "reply_lookup_failed", retryAllowed: false }, 503);
    if (saved && asText(saved.content)) return await settleAndRespond(saved, true, null, Array.isArray(saved.suggested_replies) ? saved.suggested_replies.map((value: unknown) => asText(value)).filter(Boolean).slice(0,3) : []);
    if (charge.status === "settled") return json({ status: "needs_reconciliation", retryAllowed: false }, 503);
    // A prior provider request may still have completed. Never issue a second
    // billable generation merely because its response or persistence ack was lost.
    return json({ status: "needs_reconciliation", error: "provider_generation_outcome_unknown", retryAllowed: false }, 503);
  }
  if (charge.status !== "reserved") return json({ error: "turn_not_processable" }, 409);

  // One request owns the provider call. Duplicate requests cannot generate twice.
  const { data: claimed, error: claimError } = await admin.from("chat_turn_charges")
    .update({ status: "needs_reconciliation", failure_code: "provider_generation_in_progress", updated_at: new Date().toISOString() })
    .eq("turn_id", turnId).eq("user_id", user.id).eq("status", "reserved")
    .select("turn_id").maybeSingle();
  if (claimError || !claimed) return json({ status: "needs_reconciliation", error: "generation_already_claimed", retryAllowed: false }, 503);
  await admin.from("chat_turn_events").insert({
    turn_id: turnId, user_id: user.id, event_type: "generation_started", stage: "provider_request",
  });

  let context: Awaited<ReturnType<typeof buildEncounterMessages>>;
  try {
    // The Encounter session snapshot was created server-side from the validated
    // schedule resolver. Reuse it instead of issuing a second lifecycle-table read.
    context = await buildEncounterMessages(admin, session, user.id, userMessageId, userMessage);
  } catch (error) {
    const code = String(error instanceof Error ? error.message : "encounter_context_failed").slice(0, 80);
    const released = await releaseGenerationClaim(admin, turnId, user.id);
    await admin.from("chat_turn_events").insert({
      turn_id: turnId, user_id: user.id, event_type: "generation_context_failed", stage: "context", error_code: code,
    });
    if (!released) return json({ status: "needs_reconciliation", error: "generation_claim_release_unconfirmed", retryAllowed: false }, 503);
    return json({ error: "encounter_context_unavailable", retryAllowed: true }, 503);
  }

  let providerResponse: Awaited<ReturnType<typeof requestOpenRouterChatCompletion>>;
  try {
    providerResponse = await requestOpenRouterChatCompletion({
      messages: context.messages, apiKey: openRouterKey, model: POYOZZ_DEFAULT_CHAT_MODEL,
      timeoutMs: 55_000, temperature: 0.85, responseFormat: { type: "json_object" },
      telemetryAdmin: admin, telemetryUserId: user.id, telemetryFeatureType: "encounter_chat",
    });
  } catch (error) {
    const code = error instanceof Error && error.name === "AbortError"
      ? "provider_request_timeout" : "provider_request_failed";
    await recordRoleplayGenerationFailureOnce(admin, user.id, turnId, code);
    const refunded = await refundEncounterTurn(admin, user.id, turnId, assistantMessageId, code);
    if (!refunded) {
      await admin.from("chat_turn_events").insert({
        turn_id: turnId, user_id: user.id, event_type: "needs_reconciliation", stage: "provider_request_refund", error_code: "refund_outcome_unknown",
      });
      return json({ status: "needs_reconciliation", error: "refund_outcome_unknown", retryAllowed: false }, 503);
    }
    return json({ status: "refunded", error: code, balance: {
      silver_coins: refunded.balance_silver, diamonds: refunded.balance_diamonds,
    } });
  }

  const recordUsage = (messageId: string | null, requestStatus: "completed" | "failed") =>
    recordChatModelUsage(admin, {
      userId: user.id, sessionId, turnId, assistantMessageId: messageId,
      requestedModel: POYOZZ_DEFAULT_CHAT_MODEL, providerResponse, requestStatus,
    });
  const providerResult = providerResponse.result;
  const diagnosticId = await recordAiGenerationDiagnostic(admin, {
    generationType: "encounter_chat", userId: user.id, characterId: session.character_id,
    sessionId, turnId, model: providerResponse.model, provider: providerResponse.provider,
    requestId: providerResponse.requestId, httpStatus: providerResponse.httpStatus,
    finishReason: providerResponse.finishReason, responseContentType: providerResponse.responseContentType,
    responseBodyLength: providerResponse.responseBodyLength, responseParsed: providerResponse.responseParsed,
    rawOutputText: providerResponse.rawOutputText || (providerResult.kind === "generated" ? providerResult.text : ""),
    rawResponseBody: providerResponse.rawResponseBody,
    refusalText: providerResponse.rawRefusalText, usage: providerResponse.usage,
    status: providerResult.kind === "generated" ? "received" : "failed",
    failureStage: providerResult.kind === "generated" ? null : "provider_response",
    failureCode: providerResult.kind === "provider_error" ? providerResult.code :
      providerResult.kind === "content_rejected" ? "provider_content_rejected" :
      providerResult.kind === "empty_output" ? "empty_output" : null,
  });
  if (providerResult.kind !== "generated") {
    if (providerResult.kind === "empty_output") {
      await recordRoleplayGenerationFailureOnce(admin, user.id, turnId, "empty_output");
    } else if (providerResult.kind === "provider_error" &&
        (providerResponse.httpStatus === 408 || providerResponse.httpStatus === 429 || providerResponse.httpStatus >= 500)) {
      await recordRoleplayGenerationFailureOnce(admin, user.id, turnId, "provider_http_" + providerResponse.httpStatus);
    }
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "provider_response",
      failureCode: providerResult.kind === "provider_error" ? providerResult.code :
        providerResult.kind === "content_rejected" ? "provider_content_rejected" : "empty_output" });
    await recordUsage(null, "failed");
    const failureCode = providerResult.kind === "provider_error" ? providerResult.code :
      providerResult.kind === "content_rejected" ? "provider_content_rejected" : "empty_output";
    const walletFailureCode = providerResult.kind === "provider_error" &&
      (providerResponse.httpStatus === 408 || providerResponse.httpStatus === 429 || providerResponse.httpStatus >= 500)
      ? "provider_http_" + providerResponse.httpStatus
      : providerResult.kind === "empty_output" ? "empty_output"
      : providerResult.kind === "provider_error" ? "provider_request_rejected" : failureCode;
    await admin.from("chat_turn_events").insert({
      turn_id: turnId, user_id: user.id, event_type: "provider_response_diagnostic",
      stage: "provider_response", error_code: failureCode,
      retryable: providerResult.kind === "provider_error" ? providerResult.retryable : false,
      http_status: providerResponse.httpStatus,
      gateway_request_id: /^[A-Za-z0-9._:-]{1,128}$/.test(providerResponse.requestId) ? providerResponse.requestId : null,
    });
    // Encounter promises no user charge whenever no valid character reply is delivered.
    const refunded = await refundEncounterTurn(admin, user.id, turnId, assistantMessageId, walletFailureCode);
    if (!refunded) {
      return json({ status: "needs_reconciliation", error: "refund_outcome_unknown", retryAllowed: false }, 503);
    }
    return json({
      status: providerResult.kind === "content_rejected" ? "content_rejected" : "provider_error_refunded",
      error: failureCode,
      balance: { silver_coins: refunded.balance_silver, diamonds: refunded.balance_diamonds },
    });
  }

  const parsedOutput = parseEncounterTurnOutput(providerResult.text, asText(session.character_name) || asText(snapshot.name) || asText(snapshot.displayName) || asText(snapshot.display_name) || asText(snapshot.characterName) || "角色");
  const replyText = parsedOutput?.reply || "";
  if (parsedOutput) {
    parsedOutput.suggestedReplies = resolveRoleplaySuggestionSlots(
      parsedOutput.suggestedReplies,
      findLatestValidRoleplaySuggestions(context.priorSuggestionSets),
    );
    // Persist the exact real-time clock that was included in the AI prompt.
    parsedOutput.storyTime = context.currentGameTime;
  }
  if (!parsedOutput || !replyText || findPrivateContextLeak(providerResult.text, context.protectedContext, context.priorAssistantOutputs)) {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "output_screening", failureCode: replyText ? "private_context_output_blocked" : "invalid_encounter_ai_output", validationErrors: [replyText ? "private_context_output_blocked" : "invalid_encounter_ai_output"] });
    await recordUsage(null, "failed");
    const failureCode = replyText ? "private_context_output_blocked" : "invalid_encounter_envelope";
    await admin.from("chat_turn_events").insert({
      turn_id: turnId, user_id: user.id, event_type: "encounter_output_rejected", stage: "output_screening", error_code: failureCode,
    });
    const refunded = await refundEncounterTurn(admin, user.id, turnId, assistantMessageId, failureCode);
    if (!refunded) return json({ status: "needs_reconciliation", error: "refund_outcome_unknown", retryAllowed: false }, 503);
    return json({ status: "refunded", error: failureCode, balance: {
      silver_coins: refunded.balance_silver, diamonds: refunded.balance_diamonds,
    } });
  }

  await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "completed", failureStage: null, failureCode: null });
  const assistantRow = {
    id: assistantMessageId, session_id: sessionId, role: "assistant",
    content: replyText, affinity_delta: parsedOutput.affinityDelta, suggested_replies: parsedOutput.suggestedReplies, created_at: new Date().toISOString(),
  };
  const { error: insertError } = await admin.from("chat_messages").insert(assistantRow);
  let reply: DbRow = {
    ...assistantRow,
    relationship_event: parsedOutput.relationshipEvent || null,
    relationship_initialization: parsedOutput.relationshipInitialization || null,
  };
  if (insertError) {
    const { data: existing, error: verifyError } = await findSavedReply();
    if (verifyError) return json({ status: "needs_reconciliation", error: "reply_write_outcome_unknown", retryAllowed: false }, 503);
    if (!existing || !asText(existing.content)) {
      await recordUsage(null, "failed");
      const refunded = await refundEncounterTurn(admin, user.id, turnId, assistantMessageId, "assistant_persistence_failed");
      if (refunded) return json({ status: "refunded", balance: {
        silver_coins: refunded.balance_silver, diamonds: refunded.balance_diamonds,
      } });
      return json({ status: "needs_reconciliation", error: "assistant_persistence_refund_unknown", retryAllowed: false }, 503);
    }
    if (asText(existing.content) !== replyText) {
      return json({ status: "needs_reconciliation", error: "assistant_message_id_collision", retryAllowed: false }, 409);
    }
    reply = {
      ...existing,
      relationship_event: parsedOutput.relationshipEvent || null,
      relationship_initialization: parsedOutput.relationshipInitialization || null,
    };
  }

  await recordUsage(assistantMessageId, "completed");
  const visuals = await resolveEncounterVisuals(admin, session, parsedOutput);
  const { error: visualPersistError } = await admin.from("encounter_turn_visuals").upsert({
    message_id: assistantMessageId,
    session_id: sessionId,
    character_id: session.character_id,
    illustration_id: visuals.illustrationId,
    scene_background_id: visuals.sceneBackgroundId,
  }, { onConflict: "message_id" });
  if (visualPersistError) {
    await admin.from("chat_turn_events").insert({
      turn_id: turnId, user_id: user.id, event_type: "encounter_visual_persistence_failed",
      stage: "visual_persistence", error_code: "visual_metadata_write_failed",
    });
  }
  return await settleAndRespond(reply, false, visuals, parsedOutput.suggestedReplies.filter((value: unknown) => asText(value)), parsedOutput.storyTime);
});
