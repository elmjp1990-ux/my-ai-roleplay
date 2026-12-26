import { detectPlayerSummaryLanguage } from "./story-summary-language.ts";
import { requestOpenRouterChatCompletion } from "./openrouter-chat-completions.ts";
import { asRecord as row, asTrimmedString as str } from "./ai-value-utils.ts";
import { recordAiGenerationDiagnostic, updateAiGenerationDiagnostic } from "./ai-generation-diagnostics.ts";
import { buildGroupStorySummarySource, buildSingleStorySummarySource } from "./story-memory-summary-source.mjs";

type DbRow = Record<string, unknown>;
const SUMMARY_INTERVAL = 5;

function summaryLengthInstruction(language: string): string {
  return language.includes("英文")
    ? "英文摘要建議控制在 60～100 字元，約為中文篇幅的兩倍；只在完整表達必要重點時使用較長篇幅，不要冗長。此字數僅供撰寫參考，不是輸出限制。"
    : "繁體中文、簡體中文、日文及韓文摘要建議控制在 30～50 字元，篇幅精簡；只保留必要重點，不要冗長。至少保留一個完整事件或明確約定，不要為湊字數重複背景。此字數僅供撰寫參考，不是輸出限制。";
}

function normalizeStoryMemorySummaryText(value: unknown): string {
  // Length ranges are prompt guidance only. Never reject or truncate a
  // non-empty model summary because it is shorter or longer than suggested.
  return str(value).replace(/\s+/g, " ").trim();
}

function isValidStoryMemorySummaryText(value: string): boolean {
  return Boolean(normalizeStoryMemorySummaryText(value));
}

const usageSnapshot = (usage: DbRow) => {
  const numeric = (value: unknown): number | null => {
    if (value === null || value === undefined || value === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };
  return {
    prompt_tokens: numeric(usage.prompt_tokens),
    completion_tokens: numeric(usage.completion_tokens),
    total_tokens: numeric(usage.total_tokens),
    cost_usd: numeric(usage.cost),
  };
};

export async function recordChatModelUsage(
  admin: any,
  input: {
    userId: string;
    sessionId: string;
    turnId: string;
    assistantMessageId: string | null;
    requestedModel: string;
    providerResponse: { model: string; provider: string; requestId: string; usage: DbRow };
    requestStatus: "completed" | "failed";
  },
): Promise<void> {
  const usage = usageSnapshot(input.providerResponse.usage);
  const requestId = /^[A-Za-z0-9._:-]{1,128}$/.test(input.providerResponse.requestId)
    ? input.providerResponse.requestId
    : null;
  const { error } = await admin.from("ai_model_usage").insert({
    user_id: input.userId,
    session_id: input.sessionId,
    turn_id: input.turnId,
    assistant_message_id: input.assistantMessageId,
    generation_type: "chat_response",
    model: input.providerResponse.model || input.requestedModel,
    provider: input.providerResponse.provider || "deepinfra",
    gateway_request_id: requestId,
    prompt_tokens: usage.prompt_tokens,
    completion_tokens: usage.completion_tokens,
    total_tokens: usage.total_tokens,
    cost_usd: usage.cost_usd,
    status: input.requestStatus,
    processed_at: new Date().toISOString(),
  });
  if (error) console.error("AI usage record write failed:", error.code || "database_error");
}

type MemorySummaryUsage = ReturnType<typeof usageSnapshot>;
const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function mergeStoryTimeline(previous: unknown, next: unknown, currentStoryTime = ""): Record<string, unknown> | null {
  const prior = isPlainRecord(previous) ? previous : {};
  const latest = isPlainRecord(next) ? next : {};
  const events = [...(Array.isArray(prior.events) ? prior.events : []), ...(Array.isArray(latest.events) ? latest.events : [])].filter(isPlainRecord);
  const seen = new Set<string>();
  const retained = events.filter((event) => {
    const key = [str(event.event_time), str(event.event)].join("|").toLowerCase();
    if (!str(event.event) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(-40);
  const time = currentStoryTime || str(latest.current_story_time) || str(prior.current_story_time);
  const relationship = str(latest.relationship_state) || str(prior.relationship_state);
  const constraints = Array.from(new Set([
    ...(Array.isArray(prior.time_constraints) ? prior.time_constraints.filter((v): v is string => typeof v === "string") : []),
    ...(Array.isArray(latest.time_constraints) ? latest.time_constraints.filter((v): v is string => typeof v === "string") : []),
    "相對時間詞以 current_story_time 與事件絕對日期計算；已過兩天以上不可稱為昨晚。",
  ])).slice(-12);
  return time || retained.length || relationship ? {
    current_story_time: time, events: retained, relationship_state: relationship, time_constraints: constraints,
  } : null;
}

async function generateMemorySummary(
  admin: any,
  userId: string,
  messages: Array<{ role: "system" | "user"; content: string }>,
  apiKey: string,
  previousBatch: DbRow | null,
  model: string,
  providerName: string,
) {
  const normalizedProvider = providerName.toLowerCase().replace(/[^a-z0-9]/g, "");
  const provider = normalizedProvider.includes("inference") ? "inference-net" : "deepinfra";
  const response = await requestOpenRouterChatCompletion({
    messages,
    apiKey,
    model,
    provider,
    disableProviderFallback: true,
    retrySameProviderOnRateLimit: true,
    timeoutMs: 45_000,
    temperature: 0.2,
    responseFormat: { type: "json_object" },
    telemetryAdmin: admin, telemetryUserId: userId, telemetryFeatureType: "memory_summary",
  });
  const usage = usageSnapshot(response.usage);
  const priorUsage = usageSnapshot({
    prompt_tokens: previousBatch?.prompt_tokens,
    completion_tokens: previousBatch?.completion_tokens,
    total_tokens: previousBatch?.total_tokens,
    cost: previousBatch?.cost_usd,
  });
  const accumulatedUsage: MemorySummaryUsage = {
    prompt_tokens: priorUsage.prompt_tokens === null && usage.prompt_tokens === null ? null : (priorUsage.prompt_tokens || 0) + (usage.prompt_tokens || 0),
    completion_tokens: priorUsage.completion_tokens === null && usage.completion_tokens === null ? null : (priorUsage.completion_tokens || 0) + (usage.completion_tokens || 0),
    total_tokens: priorUsage.total_tokens === null && usage.total_tokens === null ? null : (priorUsage.total_tokens || 0) + (usage.total_tokens || 0),
    cost_usd: priorUsage.cost_usd === null && usage.cost_usd === null ? null : (priorUsage.cost_usd || 0) + (usage.cost_usd || 0),
  };
  const requestId = /^[A-Za-z0-9._:-]{1,128}$/.test(response.requestId) ? response.requestId : null;
  const rawOutput = response.result.kind === "generated" ? response.result.text.trim() : "";
  let summary = "";
  let affinityCorrection = 0;
  let affinityReason = "";
  let storyTimeline: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(rawOutput) as Record<string, unknown>;
    summary = normalizeStoryMemorySummaryText(parsed.summary);
    const correction = parsed.affinity_correction;
    if (typeof correction === "number" && Number.isInteger(correction) && correction >= -5 && correction <= 5) {
      affinityCorrection = correction;
    }
    affinityReason = typeof parsed.affinity_reason === "string" ? parsed.affinity_reason.trim().slice(0, 280) : "";
    storyTimeline = isPlainRecord(parsed.story_timeline) ? parsed.story_timeline : null;
  } catch {
    // Legacy plain-text summaries remain usable, but cannot adjust affinity.
    summary = normalizeStoryMemorySummaryText(rawOutput);
  }
  return { response, summary, affinityCorrection, affinityReason, storyTimeline, requestId, usage: accumulatedUsage };
}

function summaryUsageMetadata(generation: Awaited<ReturnType<typeof generateMemorySummary>>) {
  return {
    model: generation.response.model,
    provider: generation.response.provider,
    gateway_request_id: generation.requestId,
    prompt_tokens: generation.usage.prompt_tokens,
    completion_tokens: generation.usage.completion_tokens,
    total_tokens: generation.usage.total_tokens,
    cost_usd: generation.usage.cost_usd,
  };
}

export async function processDueStoryMemorySummary(
  admin: any,
  session: DbRow,
  userId: string,
  apiKey: string,
  conversationModel: string,
  conversationProvider: string,
): Promise<void> {
  const sessionId = str(session.id);
  const { count: settledCount, error: countError } = await admin
    .from("chat_turn_charges")
    .select("turn_id", { count: "exact", head: true })
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .eq("status", "settled");
  if (countError) throw new Error("memory_summary_turn_count_failed");
  const eligibleBatchCount = Math.floor(Number(settledCount || 0) / SUMMARY_INTERVAL);
  if (eligibleBatchCount < 1) return;

  const { data: existingRows, error: existingError } = await admin
    .from("ai_model_usage")
    .select("id,batch_number,status,summary,story_timeline,memory_state,created_at,prompt_tokens,completion_tokens,total_tokens,cost_usd")
    .eq("session_id", sessionId)
    .eq("generation_type", "memory_summary")
    .order("batch_number", { ascending: true });
  if (existingError) throw new Error("memory_summary_batch_lookup_failed");
  const rows = Array.isArray(existingRows) ? existingRows : [];

  // Process the oldest incomplete batch. Later turns retry a failed batch first.
  let batchNumber = 0;
  let existingBatch: DbRow | null = null;
  for (let candidate = 1; candidate <= eligibleBatchCount; candidate++) {
    const found = rows.find((item: DbRow) => Number(item.batch_number) === candidate) || null;
    if (found?.status === "completed") {
      // Evicted batches are intentionally retired, not failed generations.
      if (found.memory_state === "evicted") continue;
      const existingSummary = str(found.summary);
      if (isValidStoryMemorySummaryText(existingSummary)) continue;
      // A completed non-empty summary is valid regardless of its character count.
      // Do not rewrite historical batches just because their length differs from prompt guidance.
      const { data: released, error: releaseError } = await admin
        .from("ai_model_usage")
        .update({ status: "failed", processed_at: new Date().toISOString() })
        .eq("id", str(found.id))
        .eq("status", "completed")
        .select("id")
        .maybeSingle();
      if (releaseError || !released) return;
      existingBatch = { ...found, status: "failed" };
    } else if (found?.status === "processing") {
      const createdAt = Date.parse(str(found.created_at));
      if (!Number.isFinite(createdAt) || Date.now() - createdAt < 120_000) return;
      const { data: released, error: releaseError } = await admin
        .from("ai_model_usage")
        .update({ status: "failed" })
        .eq("id", str(found.id))
        .eq("status", "processing")
        .select("id")
        .maybeSingle();
      if (releaseError || !released) return;
      existingBatch = { ...found, status: "failed" };
    } else {
      existingBatch = found;
    }
    batchNumber = candidate;
    break;
  }
  if (!batchNumber) return;

  const offset = (batchNumber - 1) * SUMMARY_INTERVAL;
  const { data: turns, error: turnsError } = await admin
    .from("chat_turn_charges")
    .select("turn_id,user_message_id,assistant_message_id,created_at,story_time")
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .eq("status", "settled")
    .order("created_at", { ascending: true })
    .range(offset, offset + SUMMARY_INTERVAL - 1);
  if (turnsError || !Array.isArray(turns) || turns.length !== SUMMARY_INTERVAL) {
    throw new Error("memory_summary_source_turns_unavailable");
  }
  const sourceTurnIds = turns.map((turn: DbRow) => str(turn.turn_id));
  const messageIds = [...new Set(turns.flatMap((turn: DbRow) => [
    str(turn.user_message_id), str(turn.assistant_message_id),
  ]).filter(Boolean))];

  let batchRowId = str(existingBatch?.id);
  if (existingBatch?.status === "failed") {
    const { data: claimed, error: claimError } = await admin
      .from("ai_model_usage")
      .update({
        status: "processing",
        summary: null,
        processed_at: null,
        source_turn_ids: sourceTurnIds,
        model: conversationModel,
        provider: conversationProvider,
      })
      .eq("id", batchRowId)
      .eq("status", "failed")
      .select("id")
      .maybeSingle();
    if (claimError || !claimed) return;
    batchRowId = str(claimed.id);
  } else if (!existingBatch) {
    const { data: created, error: createError } = await admin
      .from("ai_model_usage")
      .insert({
        user_id: userId,
        session_id: sessionId,
        generation_type: "memory_summary",
        batch_number: batchNumber,
        source_turn_ids: sourceTurnIds,
        model: conversationModel,
        provider: conversationProvider,
        status: "processing",
      })
      .select("id")
      .maybeSingle();
    if (createError || !created) {
      if (createError?.code === "23505") return;
      throw new Error("memory_summary_batch_create_failed");
    }
    batchRowId = str(created.id);
  }
  if (!batchRowId) return;

  const { data: sourceMessages, error: messagesError } = messageIds.length
    ? await admin
      .from("chat_messages")
      .select("id,role,content,deleted_at")
      .eq("session_id", sessionId)
      .in("id", messageIds)
    : { data: [], error: null };
  if (messagesError || !Array.isArray(sourceMessages)) {
    await admin.from("ai_model_usage").update({
      status: "failed", processed_at: new Date().toISOString(),
    }).eq("id", batchRowId).eq("status", "processing");
    throw new Error("memory_summary_source_lookup_failed");
  }

  const previousBatch = rows
    .filter((item: DbRow) =>
      Number(item.batch_number) < batchNumber &&
      item.status === "completed" &&
      item.memory_state === "included" &&
      Boolean(str(item.summary))
    )
    .sort((left: DbRow, right: DbRow) => Number(right.batch_number) - Number(left.batch_number))[0] || null;
  const sessionData = row(session.session_data);
  // If summary batches exist but were intentionally cleared by the user,
  // never resurrect the stale session_data.summary fallback.
  const previousSummary = str(previousBatch?.summary) ||
    (rows.length === 0 ? str(sessionData.summary) : "");
  const previousTimeline = previousBatch?.story_timeline ?? null;
  const { data: worldState } = await admin.from("story_world_states").select("story_time").eq("session_id", sessionId).maybeSingle();
  const authoritativeStoryTime = str(worldState?.story_time);
  const characterName = str(session.character_name) || "角色";
  const summarySource = buildSingleStorySummarySource(turns, sourceMessages, characterName);
  const playerMessages = summarySource.playerMessages;
  const summaryLanguage = detectPlayerSummaryLanguage(playerMessages);
  const transcript = summarySource.transcript;
  const { data: relationshipState, error: relationshipStateError } = await admin
    .from("story_relationship_states")
    .select("affinity,relationship_stage")
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (relationshipStateError || !relationshipState) {
    await admin.from("ai_model_usage").update({ status: "failed", processed_at: new Date().toISOString() })
      .eq("id", batchRowId).eq("status", "processing");
    throw new Error("story_relationship_state_unavailable");
  }

  let generated;
  try {
    generated = await generateMemorySummary(admin, userId, [
      {
        role: "system",
        content: [
          "你是 POYOZZ 的長期劇情記憶整理器與關係校正器。每次只整理本批新增的五個已完成回合，產生一則獨立的本批重點摘要，供角色下次接續故事使用。",
          "只輸出 JSON object：{\"summary\":\"依語言長度規格撰寫的本批摘要\",\"affinity_correction\":0,\"affinity_reason\":\"校正理由\",\"story_timeline\":{\"current_story_time\":\"目前故事內絕對日期時間或空字串\",\"events\":[{\"event\":\"事件\",\"event_time\":\"YYYY-MM-DD 或明確時間\",\"elapsed_since_previous\":\"與前一事件相隔多久；未知則填未知\",\"time_precision\":\"exact|approximate|sequence_only|unknown\",\"importance\":\"high|normal\"}],\"relationship_state\":\"目前已確認關係狀態\",\"time_constraints\":[\"時間規則\"]}}。不要 Markdown 或其他文字。",
          summaryLengthInstruction(summaryLanguage) + " 單一精簡段落，不要標題、條列、分析、背景鋪陳或補充說明。只保留本批最重要的事件、關係變化、承諾或待續事項，不逐回合重述、不寫冗長心理描寫。摘要必須使用玩家本批對話主要輸入語言及文字系統；本批判定語言為：" + summaryLanguage + "。嚴禁將玩家使用的繁體中文轉成簡體中文，也不可自行固定使用中文；若玩家使用英文、日文、韓文或其他語言，摘要就用該語言。只摘要本批五回合新發生的重點，不要把前一批摘要的 1～5 回合事件再次寫入；既有摘要只供理解長期背景，除非本批有明確更新，否則不要重述。",
          "好感度校正不是把這五回合的變化重新累加。每回合好感度已即時微調；請檢視五回合完整互動後，判斷目前累積值是否需要小幅修正，只回傳 -5 到 5 的整數 correction。若逐回合評估合理就填 0；不可把五回合淨變化再加一次，也不可因單次甜蜜互動直接跳級。",
          "優先保留玩家明確偏好、角色關係變化、重要共同事件、承諾、界線、情緒轉折，以及尚未完成或下次要接續的事情。",
          "story_timeline 是內部 AI 專用，不是玩家可見摘要。必須承接既有時間軸並保留舊的重要事件，只新增或修正本批確實發生的事件。每個事件都必須盡量使用本回合標記的角色手機時間；另記錄 elapsed_since_previous 與 time_precision。精確時間未被保存或對話未明確提供時，填未知或 sequence_only，不可拿伺服器時間、created_at 或目前時間倒推。不得把整批事件都套用同一個 current_story_time。相對時間詞以系統提供的 current_story_time 和逐回合手機時間計算；已過兩天以上不可稱為昨晚。",
          "只記錄確實發生或明確約定的內容。不可推測、補造事件、替玩家決定想法或行動，也不可把角色提出但未完成的事寫成已完成。每一條摘要或 story_timeline 事件都必須能由本批原始對話直接證明；前一批摘要只能作背景，不能作為補造新事件的證據。玩家以 *...* 寫出的內容需先依語意辨識可觀察動作與未說出口的內心話，內心話／私下意圖不能寫成角色已知資訊、玩家已說出口的內容或已發生的外在行動。若原始對話未明確記載玩家喝醉、失憶、交付物品、出門、回家或其他行動，絕不可新增這類事件；未記錄即視為未知，不可補完。",
          "若本批出現「此訊息已刪除」或「訊息已不存在」標記，代表該內容不可讀取或已被玩家刪除；必須完全略過，不可推測、還原或寫入摘要，但仍要完成本批五回合摘要。",
          "若新對話明確更正舊記憶，以玩家最新明確更正為準。不要因追求精簡而遺失重要承諾或未完成事項。",
        ].join("\n"),
      },
      {
        role: "user",
        content: "【既有記憶摘要（僅供背景參照，不可重複寫入本批摘要）】\n" + (previousSummary || "尚無既有摘要") +
          "\n\n【目前好感度】" + String(relationshipState.affinity) + "；目前關係階段：" + str(relationshipState.relationship_stage) +
          "\n\n【既有內部故事時間軸】\n" + JSON.stringify(previousTimeline || {}) +
          "\n\n【系統目前故事時間】\n" + (authoritativeStoryTime || "目前未提供") +
          "\n\n【本次新增的五回合對話】\n" + transcript +
          "\n\n請依指定 JSON 格式輸出只涵蓋本批新增五回合的摘要，以及必要的好感度小幅校正；不要重述既有摘要。",
      },
    ], apiKey, existingBatch, conversationModel, conversationProvider);
  } catch {
    await admin.from("ai_model_usage").update({
      status: "failed", processed_at: new Date().toISOString(),
    }).eq("id", batchRowId).eq("status", "processing");
    throw new Error("memory_summary_provider_request_failed");
  }

  const { summary, affinityCorrection, affinityReason, storyTimeline } = generated;
  const mergedStoryTimeline = mergeStoryTimeline(previousTimeline, storyTimeline, authoritativeStoryTime);
  const response = generated.response;
  const diagnosticId = await recordAiGenerationDiagnostic(admin, {
    generationType: "memory_summary", userId, characterId: str(session.character_id),
    sessionId, batchNumber, model: response.model, provider: response.provider,
    requestId: response.requestId, httpStatus: response.httpStatus, finishReason: response.finishReason,
    responseContentType: response.responseContentType, responseBodyLength: response.responseBodyLength,
    responseParsed: response.responseParsed,
    rawOutputText: response.rawOutputText || (response.result.kind === "generated" ? response.result.text : ""),
    rawResponseBody: response.rawResponseBody,
    refusalText: response.rawRefusalText, usage: response.usage,
    status: summary && response.result.kind === "generated" ? "received" : "failed",
    failureStage: summary && response.result.kind === "generated" ? null : "summary_output_validation",
    failureCode: summary ? null : response.result.kind === "provider_error" ? response.result.code :
      response.result.kind === "content_rejected" ? "provider_content_rejected" : "memory_summary_invalid",
  });
  if (response.httpStatus < 200 || response.httpStatus >= 300 || !summary) {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "summary_output_validation", failureCode: "memory_summary_invalid" });
    await admin.from("ai_model_usage").update({
      status: "failed",
      ...summaryUsageMetadata(generated),
      processed_at: new Date().toISOString(),
    }).eq("id", batchRowId).eq("status", "processing");
    return;
  }

  const { error: relationshipBatchError } = await admin.rpc("complete_story_relationship_batch", {
    p_session_id: sessionId,
    p_user_id: userId,
    p_character_id: session.character_id ?? null,
    p_batch_number: batchNumber,
    p_source_turn_ids: sourceTurnIds,
    p_summary: summary,
    p_affinity_delta: affinityCorrection,
    p_evaluation: { reason: affinityReason, source: "five_turn_summary_calibration" },
  });
  if (relationshipBatchError) {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "summary_persistence", failureCode: "story_relationship_batch_persist_failed" });
    await admin.from("ai_model_usage").update({ status: "failed", processed_at: new Date().toISOString() })
      .eq("id", batchRowId).eq("status", "processing");
    throw new Error("story_relationship_batch_persist_failed");
  }

  const { error: completeError } = await admin.from("ai_model_usage").update({
    status: "completed",
    memory_state: "included",
    summary,
    story_timeline: mergedStoryTimeline,
    ...summaryUsageMetadata(generated),
    processed_at: new Date().toISOString(),
  }).eq("id", batchRowId).eq("status", "processing");
  if (completeError) {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "summary_persistence", failureCode: "memory_summary_result_persist_failed" });
    throw new Error("memory_summary_result_persist_failed");
  }
  const { error: capacityError } = await admin.rpc("apply_story_memory_capacity", { p_session_id: sessionId, p_batch_number: batchNumber });
  if (capacityError) {
    console.warn("story_memory_capacity_apply_failed", { code: capacityError.code || "unknown" });
    throw new Error("story_memory_capacity_apply_failed");
  }
  await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "completed", failureStage: null, failureCode: null });
}

/**
 * Group Story memory uses the same five-completed-turn cadence and summary model
 * as single Story chats. Group transcripts are read from durable group turn rows;
 * raw prompts and provider output are never copied into operational logs.
 */
export async function processDueGroupMemorySummary(
  admin: any,
  groupId: string,
  userId: string,
  apiKey: string,
  conversationModel: string,
  conversationProvider: string,
): Promise<void> {
  const { count: completedTurnCount, error: countError } = await admin
    .from("chat_group_turns")
    .select("id", { count: "exact", head: true })
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .eq("status", "completed");
  if (countError) throw new Error("group_memory_summary_turn_count_failed");
  const eligibleBatchCount = Math.floor(Number(completedTurnCount || 0) / SUMMARY_INTERVAL);
  if (eligibleBatchCount < 1) return;

  const { data: existingRows, error: existingError } = await admin
    .from("chat_group_memory_summaries")
    .select("id,batch_number,status,summary,story_timeline,memory_state,created_at,prompt_tokens,completion_tokens,total_tokens,cost_usd")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .order("batch_number", { ascending: true });
  if (existingError) throw new Error("group_memory_summary_batch_lookup_failed");
  const rows = Array.isArray(existingRows) ? existingRows : [];

  let batchNumber = 0;
  let existingBatch: DbRow | null = null;
  for (let candidate = 1; candidate <= eligibleBatchCount; candidate++) {
    const found = rows.find((item: DbRow) => Number(item.batch_number) === candidate) || null;
    if (found?.status === "completed") {
      // Evicted batches are intentionally retired, not failed generations.
      if (found.memory_state === "evicted") continue;
      const existingSummary = str(found.summary);
      if (isValidStoryMemorySummaryText(existingSummary)) continue;
      // A completed non-empty summary is valid regardless of its character count.
      const { data: released, error: releaseError } = await admin
        .from("chat_group_memory_summaries")
        .update({ status: "failed", processed_at: new Date().toISOString() })
        .eq("id", str(found.id))
        .eq("status", "completed")
        .select("id")
        .maybeSingle();
      if (releaseError || !released) return;
      existingBatch = { ...found, status: "failed" };
    } else if (found?.status === "processing") {
      const createdAt = Date.parse(str(found.created_at));
      if (!Number.isFinite(createdAt) || Date.now() - createdAt < 120_000) return;
      const { data: released, error: releaseError } = await admin
        .from("chat_group_memory_summaries")
        .update({ status: "failed" })
        .eq("id", str(found.id))
        .eq("status", "processing")
        .select("id")
        .maybeSingle();
      if (releaseError || !released) return;
      existingBatch = { ...found, status: "failed" };
    } else {
      existingBatch = found;
    }
    batchNumber = candidate;
    break;
  }
  if (!batchNumber) return;

  const offset = (batchNumber - 1) * SUMMARY_INTERVAL;
  const { data: turns, error: turnsError } = await admin
    .from("chat_group_turns")
    .select("id,request_content,created_at,completed_at,story_time")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .eq("status", "completed")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .range(offset, offset + SUMMARY_INTERVAL - 1);
  if (turnsError || !Array.isArray(turns) || turns.length !== SUMMARY_INTERVAL) {
    throw new Error("group_memory_summary_source_turns_unavailable");
  }
  const sourceTurnIds = turns.map((turn: DbRow) => str(turn.id)).filter(Boolean);
  if (sourceTurnIds.length !== SUMMARY_INTERVAL) {
    throw new Error("group_memory_summary_source_turn_ids_invalid");
  }

  let batchRowId = str(existingBatch?.id);
  if (existingBatch?.status === "failed") {
    const { data: claimed, error: claimError } = await admin
      .from("chat_group_memory_summaries")
      .update({
        status: "processing",
        summary: null,
        processed_at: null,
        source_turn_ids: sourceTurnIds,
        model: conversationModel,
        provider: conversationProvider,
      })
      .eq("id", batchRowId)
      .eq("status", "failed")
      .select("id")
      .maybeSingle();
    if (claimError || !claimed) return;
    batchRowId = str(claimed.id);
  } else if (!existingBatch) {
    const { data: created, error: createError } = await admin
      .from("chat_group_memory_summaries")
      .insert({
        group_id: groupId,
        user_id: userId,
        batch_number: batchNumber,
        source_turn_ids: sourceTurnIds,
        model: conversationModel,
        provider: conversationProvider,
        status: "processing",
      })
      .select("id")
      .maybeSingle();
    if (createError || !created) {
      if (createError?.code === "23505") return;
      throw new Error("group_memory_summary_batch_create_failed");
    }
    batchRowId = str(created.id);
  }
  if (!batchRowId) return;

  const { data: sourceMessages, error: messagesError } = await admin
    .from("chat_group_messages")
    .select("turn_id,speaker_type,speaker_snapshot,content,deleted_at,created_at,sequence_no")
    .eq("group_id", groupId)
    .in("turn_id", sourceTurnIds)
    .order("created_at", { ascending: true })
    .order("sequence_no", { ascending: true });
  if (messagesError || !Array.isArray(sourceMessages)) {
    await admin.from("chat_group_memory_summaries").update({
      status: "failed", processed_at: new Date().toISOString(),
    }).eq("id", batchRowId).eq("status", "processing");
    throw new Error("group_memory_summary_source_lookup_failed");
  }

  const previousBatch = rows
    .filter((item: DbRow) =>
      Number(item.batch_number) < batchNumber &&
      item.status === "completed" &&
      item.memory_state === "included" &&
      Boolean(str(item.summary))
    )
    .sort((left: DbRow, right: DbRow) => Number(right.batch_number) - Number(left.batch_number))[0] || null;
  const previousSummary = str(previousBatch?.summary);
  const previousTimeline = previousBatch?.story_timeline ?? null;
  const { data: groupWorldState } = await admin.from("chat_groups")
    .select("story_time").eq("id", groupId).eq("owner_id", userId).maybeSingle();
  const authoritativeStoryTime = str(groupWorldState?.story_time);
  const summarySource = buildGroupStorySummarySource(sourceTurnIds, sourceMessages, turns);
  const playerMessages = summarySource.playerMessages;
  const summaryLanguage = detectPlayerSummaryLanguage(playerMessages);
  const transcript = summarySource.transcript;

  let generated;
  try {
    generated = await generateMemorySummary(admin, userId, [
      {
        role: "system",
        content: [
          "你是 POYOZZ 的長期劇情記憶整理器。每次只整理本批新增的五個已完成群組回合，產生一則獨立的本批重點摘要，供角色下次接續故事使用。",
          "只輸出 JSON object：{\"summary\":\"依語言長度規格撰寫的本批摘要\",\"story_timeline\":{\"current_story_time\":\"目前故事內絕對日期時間或空字串\",\"events\":[{\"event\":\"事件\",\"event_time\":\"YYYY-MM-DD 或明確時間\",\"elapsed_since_previous\":\"與前一事件相隔多久；未知則填未知\",\"time_precision\":\"exact|approximate|sequence_only|unknown\",\"importance\":\"high|normal\"}],\"relationship_state\":\"目前已確認關係狀態\",\"time_constraints\":[\"時間規則\"]}}。不要 Markdown、標題、條列或其他文字。",
          summaryLengthInstruction(summaryLanguage) + " 以本批五回合為唯一摘要範圍，凝結玩家偏好、角色關係變化、重要共同事件、承諾、界線、情緒轉折，以及尚未完成或下次要接續的事情。既有摘要只供背景參照，不可再次重述前一批已記錄的事件。",
          "摘要必須使用玩家本批對話主要輸入語言及文字系統；本批判定語言為：" + summaryLanguage + "。嚴禁將玩家使用的繁體中文轉成簡體中文，也不可自行固定使用中文；若玩家使用英文、日文、韓文或其他語言，摘要就用該語言。中文字無法判定繁簡時，依 POYOZZ 繁體中文介面語系使用繁體中文。",
          "群組內每位角色的人格與發言必須分清楚，不可把不同角色的行動、背景或想法混在一起。",
          "story_timeline 是內部 AI 專用，不是玩家可見摘要。必須承接既有時間軸並保留舊的重要事件，只新增或修正本批確實發生的事件。每個事件必須盡量依照逐回合標記的角色手機時間記錄 event_time，並填寫 elapsed_since_previous 與 time_precision。時間未保存或無法確定時填未知或 sequence_only，不可使用伺服器時間、created_at 或目前現實時間倒推，也不可把整批事件全部套用同一個 current_story_time。相對時間詞依最新角色手機時間與逐回合手機時間計算；已過兩天以上不可稱為昨晚。",
          "只記錄確實發生或明確約定的內容。不可推測、補造事件、替玩家決定想法或行動，也不可把角色提出但未完成的事寫成已完成。每一條摘要或 story_timeline 事件都必須能由本批原始對話直接證明；前一批摘要只能作背景，不能作為補造新事件的證據。玩家以 *...* 寫出的內容需先依語意辨識可觀察動作與未說出口的內心話，內心話／私下意圖不能寫成角色已知資訊、玩家已說出口的內容或已發生的外在行動。若原始對話未明確記載玩家喝醉、失憶、交付物品、出門、回家或其他行動，絕不可新增這類事件；未記錄即視為未知，不可補完。",
          "若本批出現「此訊息已刪除」或「本回合訊息已刪除或不存在」標記，代表該內容不可讀取或已被玩家刪除；必須完全略過，不可推測、還原或寫入摘要，但仍要完成本批五回合摘要。",
          "若新對話明確更正舊記憶，以玩家最新明確更正為準；不可為追求精簡而遺失仍有效的重要承諾或未完成事項。",
        ].join("\n"),
      },
      {
        role: "user",
        content: "【既有摘要（僅供背景參照，不可重複寫入本批摘要）】\n" + (previousSummary || "尚無既有摘要") +
          "\n\n【既有內部故事時間軸】\n" + JSON.stringify(previousTimeline || {}) +
          "\n\n【角色手機目前顯示的故事時間】\n" + (authoritativeStoryTime || "目前未提供") +
          "\n\n【本次新增的五個群組回合】\n" + transcript +
          "\n\n請只輸出本批新增五回合的獨立摘要，不要重述既有摘要。",
      },
    ], apiKey, existingBatch, conversationModel, conversationProvider);
  } catch {
    await admin.from("chat_group_memory_summaries").update({
      status: "failed", processed_at: new Date().toISOString(),
    }).eq("id", batchRowId).eq("status", "processing");
    throw new Error("group_memory_summary_provider_request_failed");
  }

  const { summary, storyTimeline } = generated;
  const mergedStoryTimeline = mergeStoryTimeline(previousTimeline, storyTimeline, authoritativeStoryTime);
  const response = generated.response;
  const diagnosticId = await recordAiGenerationDiagnostic(admin, {
    generationType: "memory_summary", userId, sourceRef: groupId, batchNumber,
    model: response.model, provider: response.provider, requestId: response.requestId,
    httpStatus: response.httpStatus, finishReason: response.finishReason,
    responseContentType: response.responseContentType, responseBodyLength: response.responseBodyLength,
    responseParsed: response.responseParsed,
    rawOutputText: response.rawOutputText || (response.result.kind === "generated" ? response.result.text : ""),
    refusalText: response.rawRefusalText, usage: response.usage,
    status: summary && response.result.kind === "generated" ? "received" : "failed",
    failureStage: summary && response.result.kind === "generated" ? null : "group_summary_output_validation",
    failureCode: summary ? null : response.result.kind === "provider_error" ? response.result.code :
      response.result.kind === "content_rejected" ? "provider_content_rejected" : "group_memory_summary_invalid",
    metadata: { scope: "group", source_turn_ids: sourceTurnIds },
  });
  if (response.httpStatus < 200 || response.httpStatus >= 300 || !summary) {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "group_summary_output_validation", failureCode: "group_memory_summary_invalid" });
    await admin.from("chat_group_memory_summaries").update({
      status: "failed",
      ...summaryUsageMetadata(generated),
      processed_at: new Date().toISOString(),
    }).eq("id", batchRowId).eq("status", "processing");
    return;
  }

  const { data: completed, error: completeError } = await admin.from("chat_group_memory_summaries").update({
    status: "completed",
    memory_state: "included",
    summary,
    story_timeline: mergedStoryTimeline,
    ...summaryUsageMetadata(generated),
    processed_at: new Date().toISOString(),
  }).eq("id", batchRowId).eq("status", "processing").select("id").maybeSingle();
  if (completeError || !completed) {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "group_summary_persistence", failureCode: "group_memory_summary_result_persist_failed" });
    throw new Error("group_memory_summary_result_persist_failed");
  }
  const { error: capacityError } = await admin.rpc("apply_group_memory_capacity", { p_group_id: groupId, p_batch_number: batchNumber });
  if (capacityError) {
    console.warn("group_memory_capacity_apply_failed", { code: capacityError.code || "unknown" });
    throw new Error("group_memory_capacity_apply_failed");
  }
  await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "completed", failureStage: null, failureCode: null });
}
