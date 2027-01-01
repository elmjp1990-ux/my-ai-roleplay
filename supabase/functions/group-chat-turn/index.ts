// Single-call group AI: one model reads every character card and selects speakers.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { findPrivateContextLeak, preparePrivateContext } from "../_shared/private-context-guard.ts";
import { collectDerivedPrivateProfileValues, formatCharacterAiProfilePrompt } from "../_shared/character-ai-profile-prompt.ts";
import { filterGroupPhoneNotificationsToConfiguredFields, parseGroupSuggestedRepliesDetailed, parseGroupTurnEnvelopeDetailed, serializeGroupPhoneUpdatesForRpc } from "../_shared/group-turn-envelope.ts";
import { buildGroupMemoryContext, getGroupHistoryLimit, isCurrentGroupMemorySummary } from "../_shared/group-memory-context.ts";
import { buildPromptVariableValues } from "../_shared/prompt-context.ts";
import { requestOpenRouterChatCompletion, POYOZZ_DEFAULT_CHAT_MODEL } from "../_shared/openrouter-chat-completions.ts";
import { asRecord as asRow, asTrimmedString as asText, isUuid, jsonResponse } from "../_shared/ai-value-utils.ts";
import { recordAiGenerationDiagnostic, updateAiGenerationDiagnostic } from "../_shared/ai-generation-diagnostics.ts";
import { recordRoleplayGenerationFailureOnce } from "../_shared/roleplay-generation-guard.ts";
import { buildRoleplayResponseGuidelines, countRoleplayChineseCharacters, findLatestValidRoleplaySuggestions, POYOZZ_PLAYER_AGENCY_BOUNDARY, POYOZZ_REPLY_FORMAT_PRIORITY } from "../_shared/roleplay-response-guidelines.ts";
import { GROUP_TURN_RESPONSE_FORMAT } from "../_shared/roleplay-output-schemas.ts";
import { processDueGroupMemorySummary } from "../_shared/story-memory-summary.ts";
import { resolveStoryCharacterSource } from "../_shared/story-character-source.ts";
import { buildStoryPhoneContinuityContext, buildStoryPhoneFieldConfigs } from "../_shared/story-phone-fields.ts";
import { resolveStoryTimeContinuity } from "../_shared/story-time-continuity.mjs";
import { buildRecentPlayerFormatGuidance } from "../_shared/roleplay-format-learning.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => jsonResponse(body, status, corsHeaders);
const MODEL = POYOZZ_DEFAULT_CHAT_MODEL;
const TIMEOUT_MS = 55_000;
const CLEANUP_RESERVE_MS = 12_000;

type Speaker = { id: string; name: string; sceneId: string | null; sceneName: string; snapshot: Record<string, unknown>; phoneSettings: Record<string, unknown>; phoneNotifications: Array<{ title: string; body: string; field_index?: number; field_id?: string }> };

async function refund(admin: any, userId: string, turnId: string, code: string) {
  const { data, error } = await admin.rpc("refund_group_chat_turn", {
    p_user_id: userId, p_turn_id: turnId, p_failure_code: code,
  });
  if (error) return { confirmed: false, error: error.message };
  const result = Array.isArray(data) ? data[0] : data;
  return { confirmed: result?.status === "refunded", balance: result ? { silver_coins: result.balance_silver, diamonds: result.balance_diamonds } : null };
}


function scheduleGroupMemorySummary(admin: any, groupId: string, userId: string, apiKey: string, conversationModel: string, conversationProvider: string) {
  const task = processDueGroupMemorySummary(admin, groupId, userId, apiKey, conversationModel, conversationProvider).catch((error) => {
    console.error("Group memory summary background task failed:", error instanceof Error ? error.message : "unknown_error");
  });
  const edgeRuntime = (globalThis as typeof globalThis & {
    EdgeRuntime?: { waitUntil: (task: Promise<unknown>) => void };
  }).EdgeRuntime;
  if (edgeRuntime?.waitUntil) edgeRuntime.waitUntil(task);
  else void task;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const apiKey = Deno.env.get("OPENROUTER_API_KEY")?.trim();
  const authorization = request.headers.get("Authorization");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json({ error: "server_not_configured" }, 503);
  if (!authorization?.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
  if (!apiKey) return json({ error: "openrouter_not_configured", retryAllowed: true }, 503);

  let body: Record<string, unknown>;
  try { body = asRow(await request.json()); } catch { return json({ error: "invalid_json" }, 400); }
  const groupId = body.groupId;
  const requestKey = body.requestKey;
  const content = asText(body.content);
  if (!isUuid(groupId) || !isUuid(requestKey) || !content || content.length > 2000) {
    return json({ error: "invalid_group_turn_request" }, 400);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  const user = authData?.user;
  if (authError || !user) return json({ error: "unauthorized" }, 401);
  const { data: active, error: activeError } = await userClient.rpc("account_is_active");
  if (activeError || active !== true) return json({ error: "account_not_active" }, 403);

  // Initialize wallet using the caller's authenticated context; the reservation
  // RPC itself is service-role-only and checks group ownership again.
  const { error: walletError } = await userClient.rpc("ensure_wallet_account");
  if (walletError) return json({ error: "wallet_not_ready" }, 409);

  const { data: reservationRows, error: reserveError } = await admin.rpc("reserve_group_chat_turn", {
    p_user_id: user.id, p_group_id: groupId, p_request_key: requestKey, p_content: content,
  });
  if (reserveError) {
    const message = asText(reserveError.message);
    if (message.includes("group_insufficient_funds")) return json({ status: "insufficient_funds", error: "group_insufficient_funds" });
    if (message.includes("group_not_found_or_not_accessible")) return json({ error: "group_not_found_or_not_accessible" }, 403);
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
    if (message.includes("group_turn_in_progress")) return json({ status: "needs_reconciliation", error: "group_turn_in_progress", retryAllowed: false }, 409);
    return json({ error: "group_turn_reservation_failed" }, 503);
  }
  const reservation = Array.isArray(reservationRows) ? reservationRows[0] : reservationRows;
  if (!reservation?.turn_id) return json({ error: "group_reservation_state_missing" }, 503);
  const turnId = String(reservation.turn_id);
  if (reservation.turn_status === "completed" && reservation.charge_status === "settled") {
    const { data: priorUsage } = await admin.from("chat_group_ai_usage")
      .select("returned_model,upstream_provider")
      .eq("group_turn_id", turnId).eq("user_id", user.id).maybeSingle();
    scheduleGroupMemorySummary(
      admin, groupId, user.id, apiKey,
      asText(priorUsage?.returned_model) || MODEL,
      asText(priorUsage?.upstream_provider) || "deepinfra",
    );
    const [{ data: saved, error: savedError }, { data: phoneRows, error: phoneError }, { data: suggestionRow }, { data: worldStateRow }] = await Promise.all([
      admin.from("chat_group_messages")
        .select("id,group_id,scene_id,turn_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at")
        .eq("group_id", groupId).eq("turn_id", turnId).is("deleted_at", null)
        .order("sequence_no", { ascending: true }),
      admin.from("chat_group_members").select("character_id,phone_notifications").eq("group_id", groupId),
      admin.from("chat_group_turns").select("suggested_replies").eq("id", turnId).eq("user_id", user.id).maybeSingle(),
      admin.from("chat_groups").select("story_time,story_location").eq("id", groupId).eq("owner_id", user.id).maybeSingle(),
    ]);
    if (savedError || phoneError) return json({ status: "needs_reconciliation", error: "completed_turn_read_failed", retryAllowed: false }, 503);
    return json({
      status: "completed", turnId, messages: saved || [], idempotent: true,
      suggested_replies: Array.isArray(suggestionRow?.suggested_replies) ? suggestionRow.suggested_replies : [],
      phone_updates: (phoneRows || []).map((row: any) => ({
        characterId: row.character_id,
        notifications: Array.isArray(row.phone_notifications) ? row.phone_notifications : [],
      })),
      story_world_state: {
        storyTime: asText(worldStateRow?.story_time),
        storyLocation: asText(worldStateRow?.story_location),
      },
    });
  }
  if (!reservation.is_new) {
    if (reservation.charge_status === "refunded" || reservation.turn_status === "failed") {
      const { data: priorTurn } = await admin.from("chat_group_turns")
        .select("failure_code").eq("id", turnId).eq("user_id", user.id).maybeSingle();
      if (priorTurn?.failure_code === "provider_timeout" ||
          priorTurn?.failure_code === "provider_timeout_watchdog") {
        return json({ status: "timed_out", error: "provider_timeout", retryAllowed: false }, 200);
      }
      return json({ status: "refunded", error: "turn_already_refunded", retryAllowed: false }, 409);
    }
    if (reservation.turn_status === "processing" && reservation.charge_status === "reserved") {
      // A retry after a lost Edge Function response can expire the original turn
      // immediately, without waiting for the next cron tick.
      const { data: expirationRows, error: expirationError } = await admin.rpc("expire_group_chat_turn", {
        p_user_id: user.id, p_turn_id: turnId,
      });
      const expiration = Array.isArray(expirationRows) ? expirationRows[0] : expirationRows;
      if (expirationError) {
        return json({ status: "needs_reconciliation", error: "turn_expiration_unavailable", retryAllowed: false }, 503);
      }
      if (expiration?.status === "refunded") {
        return json({ status: "timed_out", error: "provider_timeout", retryAllowed: false }, 200);
      }
      if (expiration?.status === "completed") {
        return json({ status: "needs_reconciliation", error: "turn_completed_reload_required", retryAllowed: false }, 409);
      }
    }
    return json({ status: "needs_reconciliation", error: "turn_already_processing", retryAllowed: false }, 409);
  }

  // The DB deadline starts at reservation. Reserve twelve seconds for provider
  // cancellation, the atomic refund RPC, and the response before the 55-second watchdog.
  const processingDeadlineAt = Date.now() + TIMEOUT_MS - CLEANUP_RESERVE_MS;

  const { data: group, error: groupError } = await admin.from("chat_groups")
    .select("id,owner_id,name,world_background,scene_mode,player_name,player_persona,world_character_id,story_time,story_location,deleted_at")
    .eq("id", groupId).eq("owner_id", user.id).is("archived_at", null).is("deleted_at", null).maybeSingle();
  if (groupError || !group) {
    const refunded = await refund(admin, user.id, turnId, "group_context_unavailable");
    return json({ status: refunded.confirmed ? "refunded" : "needs_reconciliation", error: "group_context_unavailable", balance: refunded.balance, retryAllowed: false }, refunded.confirmed ? 200 : 503);
  }

  const useSharedGroupMemory = asText(group.scene_mode) === "shared";
  const [memberResult, sceneResult, playerResult, groupMemoryResult, completedGroupTurnCountResult] = await Promise.all([
    admin.from("chat_group_members")
      .select("id,group_id,character_id,position,scene_id,character_snapshot,phone_notifications")
      .eq("group_id", groupId).order("position", { ascending: true }),
    admin.from("chat_group_scenes")
      .select("id,name,description,position").eq("group_id", groupId).order("position", { ascending: true }),
    admin.from("profiles").select("id,nickname,persona_presets").eq("id", user.id).maybeSingle(),
    useSharedGroupMemory
      ? admin.from("chat_group_memory_summaries")
        .select("batch_number,summary,story_timeline,important,user_edited,processed_at,created_at")
        .eq("group_id", groupId).eq("user_id", user.id).eq("status", "completed")
        .eq("memory_state", "included")
        .not("summary", "is", null).neq("summary", "")
        .order("batch_number", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    useSharedGroupMemory
      ? admin.from("chat_group_turns")
        .select("id", { count: "exact", head: true })
        .eq("group_id", groupId).eq("user_id", user.id).eq("status", "completed")
      : Promise.resolve({ count: null, error: null }),
  ]);
  const groupMemoryLookupFailed = Boolean(groupMemoryResult.error || completedGroupTurnCountResult.error);
  if (groupMemoryLookupFailed) {
    console.warn("group_chat_turn_memory_summary_lookup_failed", {
      code: groupMemoryResult.error?.code || completedGroupTurnCountResult.error?.code || "unknown",
    });
  }
  const groupMemoryRows = !groupMemoryResult.error && Array.isArray(groupMemoryResult.data)
    ? groupMemoryResult.data.map(asRow)
    : [];
  const latestGroupMemory = groupMemoryRows.at(-1) || null;
  const groupMemoryContextData = buildGroupMemoryContext(asText(group.scene_mode), groupMemoryRows);
  // Use the same prompt-variable formatter as one-to-one Story, including its
  // separate 3,000-character pinned-memory budget and 10,000-character summary.
  const groupMemoryPromptValues = buildPromptVariableValues({
    sessionData: {
      summary: groupMemoryContextData.summary,
      memories: groupMemoryContextData.importantMemories,
    },
  });
  const groupMemoryContext = [
    groupMemoryPromptValues.SUMMARY ? "【長期群組記憶摘要】\n" + groupMemoryPromptValues.SUMMARY : "",
    groupMemoryPromptValues.MEMORY ? "【玩家珍藏／手動編輯的群組記憶】\n" + groupMemoryPromptValues.MEMORY : "",
    groupMemoryContextData.storyTimeline ? "【隱藏群組故事時間軸｜僅供角色維持劇情連續性】\n" + JSON.stringify({ ...groupMemoryContextData.storyTimeline, current_story_time: asText(group.story_time) || groupMemoryContextData.storyTimeline.current_story_time }) + "\ncurrent_story_time 以角色手機目前顯示的故事時間為準，不是現實時間。相對時間詞必須依此時間與事件絕對日期計算，禁止把已過兩天以上的事件稱為昨晚；不得向玩家解釋此內部資料。" : "",
  ].filter(Boolean).join("\n\n");
  const hasCurrentGroupMemorySummary = isCurrentGroupMemorySummary(
    latestGroupMemory,
    Number(completedGroupTurnCountResult.count || 0),
  );
  const groupHistoryLimit = getGroupHistoryLimit(
    asText(group.scene_mode),
    hasCurrentGroupMemorySummary,
    groupMemoryLookupFailed,
  );
  if (memberResult.error || sceneResult.error || playerResult.error ||
      !Array.isArray(memberResult.data) || memberResult.data.length < 1 || memberResult.data.length > 3) {
    const refunded = await refund(admin, user.id, turnId, "group_context_lookup_failed");
    return json({ status: refunded.confirmed ? "refunded" : "needs_reconciliation", error: "group_context_unavailable", balance: refunded.balance, retryAllowed: false }, refunded.confirmed ? 200 : 503);
  }

  const scenes = new Map((sceneResult.data || []).map((scene: any) => [scene.id, scene]));
  const members = memberResult.data as any[];
  const characterIds = members.map(m => m.character_id).filter(isUuid);
  const [historyResult, charactersResult, previousSuggestionsResult] = await Promise.all([
    admin.from("chat_group_messages")
      .select("turn_id,scene_id,speaker_type,speaker_snapshot,content")
      .eq("group_id", groupId).is("deleted_at", null)
      .order("created_at", { ascending: false }).order("sequence_no", { ascending: false }).order("id", { ascending: false }).limit(groupHistoryLimit),
    characterIds.length ? admin.from("characters")
      .select("id,author_id,name,intro,style,gender,age,race,tags,phone_settings,visibility,deleted_at")
      .in("id", characterIds) : Promise.resolve({ data: [], error: null }),
    admin.from("chat_group_turns").select("suggested_replies")
      .eq("group_id", groupId).eq("user_id", user.id).eq("status", "completed")
      .neq("id", turnId).order("created_at", { ascending: false }).limit(20),
  ]);
  if (historyResult.error || charactersResult.error) {
    const refunded = await refund(admin, user.id, turnId, "character_context_lookup_failed");
    return json({ status: refunded.confirmed ? "refunded" : "needs_reconciliation", error: "character_context_unavailable", balance: refunded.balance, retryAllowed: false }, refunded.confirmed ? 200 : 503);
  }

  const characters = new Map((charactersResult.data || []).map((row: any) => [row.id, row]));
  const authorPublicCharacterIds = members.flatMap((member: any) => {
    const snapshot = asRow(member.character_snapshot);
    const characterId = asText(member.character_id) || asText(snapshot.id);
    const liveCharacter = characters.get(characterId) || null;
    const source = resolveStoryCharacterSource(liveCharacter, snapshot, user.id);
    return source.isAuthor && !source.usingSnapshot && isUuid(characterId) ? [characterId] : [];
  });
  const privateRowsResult = authorPublicCharacterIds.length
    ? await admin.from("character_private_info")
      .select("character_id,author_id,private_info,personality_profile")
      .in("character_id", authorPublicCharacterIds)
    : { data: [], error: null };
  if (privateRowsResult.error) {
    const refunded = await refund(admin, user.id, turnId, "character_private_context_lookup_failed");
    return json({ status: refunded.confirmed ? "refunded" : "needs_reconciliation", error: "character_context_unavailable", balance: refunded.balance, retryAllowed: false }, refunded.confirmed ? 200 : 503);
  }
  const privateRows = new Map((privateRowsResult.data || []).map((row: any) => [row.character_id, row]));
  const speakers: Speaker[] = [];
  const protectedContext: string[] = [];
  const profileSections: string[] = [];
  const profileContextStartedAt = Date.now();
  const derivedProfileRows = await Promise.all(members.map(async (member: any) => {
    const snapshot = asRow(member.character_snapshot);
    const characterId = asText(member.character_id) || asText(snapshot.id);
    const liveCharacter = characters.get(characterId) || null;
    const source = resolveStoryCharacterSource(liveCharacter, snapshot, user.id);
    const character = source.character;
    if (!source.isAuthor || source.usingSnapshot || !isUuid(characterId) || !asText(liveCharacter?.author_id)) return [characterId, null] as const;
    const { data, error } = await admin.rpc("get_character_ai_profile_for_chat", {
      p_character_id: characterId, p_author_id: liveCharacter.author_id,
    });
    return [characterId, !error && data ? data : null] as const;
  }));
  const derivedProfiles = new Map(derivedProfileRows);
  console.info("group_chat_turn_profile_context_ready", { elapsedMs: Date.now() - profileContextStartedAt, memberCount: derivedProfiles.size });

  for (const member of members) {
    const snapshot = asRow(member.character_snapshot);
    const characterId = asText(member.character_id) || asText(snapshot.id);
    const liveCharacter = characters.get(characterId) || null;
    const characterSource = resolveStoryCharacterSource(liveCharacter, snapshot, user.id);
    const character = characterSource.character;
    const privateInfo = characterSource.isAuthor && !characterSource.usingSnapshot ? (privateRows.get(characterId) || {}) : {};
    const scene = scenes.get(member.scene_id) || {};
    const name = asText(character.name) || asText(snapshot.name) || "角色";
    if (!isUuid(characterId) || !name) continue;

    let derivedProfilePrompt = "";
    const derived = derivedProfiles.get(characterId);
    if (derived) {
      derivedProfilePrompt = formatCharacterAiProfilePrompt(derived);
      protectedContext.push(...collectDerivedPrivateProfileValues(derived));
    }
    const rawPrivate = preparePrivateContext(asText(privateInfo.private_info), privateInfo.personality_profile);
    protectedContext.push(...rawPrivate.protectedValues);
    const personality = asText(asRow(privateInfo.personality_profile).personality) ||
      asText(asRow(privateInfo.personality_profile).personality_summary);
    const rawPhoneSettings = asRow(character.phone_settings ?? character.phoneSettings ?? {});
    const phoneSettings = {
      ...rawPhoneSettings,
      noticePrompts: buildStoryPhoneFieldConfigs(
        Array.isArray(rawPhoneSettings.noticePrompts) ? rawPhoneSettings.noticePrompts : rawPhoneSettings.notices,
      ).map((field) => {
        const [display, ...rest] = field.prompt.split("|");
        return { id: field.id, display: display.trim(), instruction: rest.join("|").trim() };
      }),
    };
    const rawPhoneNotifications = Array.isArray(member.phone_notifications) ? member.phone_notifications : [];
    const phoneNotifications = filterGroupPhoneNotificationsToConfiguredFields({
      id: characterId, name, phoneSettings,
      phoneNotifications: rawPhoneNotifications.map((item: unknown) => {
        const notice = asRow(item);
        return {
          title: asText(notice.title),
          body: asText(notice.body),
          ...(Number.isInteger(notice.field_index) ? { field_index: Number(notice.field_index) } : {}),
          ...(asText(notice.field_id) ? { field_id: asText(notice.field_id) } : {}),
        };
      }).filter((notice: { title: string; body: string }) => notice.title && notice.body).slice(0, 8),
    }, asText(group.player_name) || "玩家");
    speakers.push({
      id: characterId, name, sceneId: isUuid(member.scene_id) ? member.scene_id : null,
      sceneName: asText(scene.name), snapshot, phoneSettings, phoneNotifications,
    });
    profileSections.push([
      "【角色卡 " + (speakers.length) + "｜" + name + "｜角色 ID " + characterId + "】",
      "身份與背景：" + [asText(character.gender || snapshot.gender), asText(character.age || snapshot.age), asText(character.race || snapshot.race)].filter(Boolean).join("／"),
      "角色介紹：" + (asText(character.intro) || asText(snapshot.intro)),
      "作者人格與性格設定：" + JSON.stringify(privateInfo.personality_profile || {}).slice(0, 5000),
      "性格摘要與演繹風格：" + [personality, asText(character.style || snapshot.style)].filter(Boolean).join("\n"),
      "標籤：" + JSON.stringify(character.tags || snapshot.tags || []),
      "開場情境：" + asText(snapshot.opening),
      "角色衍生扮演檔：\n" + derivedProfilePrompt,
      "所屬場景 ID：" + asText(member.scene_id) + "｜場景：" + asText(scene.name) + "｜" + asText(scene.description),
      "角色手機欄位與上一回合狀態（含同一遊戲日期時間）：" + buildStoryPhoneContinuityContext({ storyTime: asText(group.story_time), storyLocation: asText(group.story_location), fields: buildStoryPhoneFieldConfigs(rawPhoneSettings.noticePrompts ?? rawPhoneSettings.notices), states: (speakers.at(-1)?.phoneNotifications || []).map((notice: any, index: number) => ({ field_index: Number.isInteger(notice.field_index) ? notice.field_index : index, field_id: asText(notice.field_id) || undefined, title: asText(notice.title), body: asText(notice.body) })), characterName: name, playerName: asText(group.player_name) || "玩家" }),
    ].join("\n"));
  }
  if (speakers.length !== members.length) {
    const refunded = await refund(admin, user.id, turnId, "group_speaker_snapshot_invalid");
    return json({ status: refunded.confirmed ? "refunded" : "needs_reconciliation", error: "group_speaker_snapshot_invalid", balance: refunded.balance, retryAllowed: false }, refunded.confirmed ? 200 : 503);
  }

  const history = (historyResult.data || []).filter((row: any) => row.turn_id !== turnId).slice().reverse().map((row: any) => {
    const speaker = row.speaker_type === "user" ? "玩家" :
      row.speaker_type === "character" ? (asText(asRow(row.speaker_snapshot).name) || "角色") : "系統";
    const message = ["__GROUP_CONTINUE__", "（請接續目前的故事。）"].includes(asText(row.content)) ? "（玩家要求延續劇情）" : asText(row.content);
    return "[場景 " + (asText(row.scene_id) || "共同") + "] " + speaker + "：" + message;
  }).filter(Boolean).join("\n");
  const currentMessage = ["__GROUP_CONTINUE__", "（請接續目前的故事。）"].includes(content)
    ? "（玩家沒有輸入新文字，請自然延續目前場景，不要替玩家發言或決定行動。）"
    : content;
  const recentPlayerMessages = (historyResult.data || [])
    .filter((row: any) => row.speaker_type === "user" && row.turn_id !== turnId)
    .slice().reverse().slice(-2)
    .map((row: any) => asText(row.content))
    .filter((message: string) => message && !["__GROUP_CONTINUE__", "（請接續目前的故事。）"].includes(message));
  if (content && !["__GROUP_CONTINUE__", "（請接續目前的故事。）"].includes(content)) recentPlayerMessages.push(content);
  const previousGroupSuggestions = Array.isArray(previousSuggestionsResult.data)
    ? previousSuggestionsResult.data.map((row: any) => Array.isArray(row.suggested_replies) ? row.suggested_replies : [])
      .filter((items: unknown[]) => items.some((item) => typeof item === "string" && item.trim()))
    : [];
  if (previousSuggestionsResult.error) {
    console.warn("group_chat_turn_previous_suggestions_lookup_failed", { code: previousSuggestionsResult.error.code || "unknown" });
  }
  const previousAiGroupSuggestions = findLatestValidRoleplaySuggestions(previousGroupSuggestions);
  const player = asRow(playerResult.data);
  const playerName = asText(player.nickname) || "玩家";
  const worldAnchor = speakers.find(speaker => speaker.id === asText(group.world_character_id));
  const initialOpeningContext = (sceneResult.data || []).map((scene: any) => {
    const name = asText(scene.name) || "未命名場景";
    const description = asText(scene.description);
    return description ? "【" + name + "】\n" + description : "";
  }).filter(Boolean).join("\n\n");
  const systemPrompt = [
    "你是 POYOZZ 群組互動故事中的唯一 AI 扮演者。你同時讀取所有角色卡，但必須嚴格區分每位角色的人格、記憶、說話方式與場景位置。",
    "【世界與玩家】群組名稱：" + asText(group.name) + "。共同世界觀：" + asText(group.world_background) + "。世界觀參照角色：" + (worldAnchor?.name || "未指定") + "。",
    "玩家稱呼：" + (asText(group.player_name) || playerName) + "。玩家人設：" + asText(group.player_persona) + "。",
    "【角色卡與完整手機連續性資料】\n" + profileSections.join("\n\n").slice(0, 42000),
    "【群組場景模式】" + asText(group.scene_mode) + "。shared 代表角色處於同一共同場景；separate 代表每位角色只知道自己所屬場景。近期對話每行都有場景 ID；separate 模式下，角色只能依自己所屬場景的訊息回應，除非對話已合理建立資訊傳遞，否則不可引用其他場景的即時事件。",
    "【遊戲時間與地點｜全群組唯一虛構時鐘】目前遊戲時間：" + (asText(group.story_time) || "尚未確認") + "；目前遊戲地點：" + (asText(group.story_location) || "尚未確認") + "。這是虛構世界自己的日期與時鐘，絕對不是現實日期、伺服器時間、訊息 created_at 或手機裝置時間；不可讀取、推測或使用系統現在時間，也不得讀取、換算或套用任何現實時鐘。每回合都必須讀取本欄提供的上一回合 story_time，作為唯一時間基準；依本輪實際劇情推進後輸出最新時間。每回合必須依「前文已發生的事件＋玩家本輪訊息＋角色本輪敘事」判斷實際經過時間，不可只看玩家有沒有明說幾分鐘，也不可把每回合固定五分鐘當成所有情境。短暫對話通常只推進少量時間，實際分鐘數由劇情決定；買午餐並返回、步行、交通、購物、用餐、洗澡、工作或等待，都要依事件內容與合理日常耗時估算，事件有開始、過程、結束時應計入完整經過時間，同一事件不可重複累加。若本輪敘事已經寫出「買午餐回來」，不可只加五分鐘；需按購買、往返及情節中實際經過的時間推進。手機狀態（例如午休、上班、下班、通勤）必須與同一個遊戲時鐘及前文事件一致，不能只更新手機文字卻讓時鐘停在不合理時段；「目前午休／午餐時間」只可出現在故事時間 11:00～13:30，其他時段應依劇情顯示準備午餐或午休已結束，不得與時鐘矛盾。時間只能沿故事時間軸向前，絕不可倒退或回朔。【群組時間節奏】一般聊天與尚未完成的連續場景通常只推進 1～5 分鐘。晚餐的前菜、主餐、甜點，夜景聊天，以及親密互動的前戲、過程與後續階段，都要按前後回合已發生的進度估算本回合新增耗時；同一段活動持續中不可每回合重新計算整段活動的總時間，也不可因為重複提到「晚餐」「夜景」「親密」就自動增加 10～30 分鐘。只有本回合明確完成的活動，才可依本回合實際耗時增加時間；長時間跳轉必須由玩家明確提出經過時間或跨日要求。若劇情沒有經過時間，沿用原時間；若劇情有明確經過時間，必須反映在 story_time。跨日或跨週必須依實際劇情判斷，不可無故跳時，但不得設置固定最大推進幅度。後端會驗證每回合時間推進上限：一般回合最多 5 分鐘；活動場景依本回合明確事件給予有限額度；較長時間跳轉必須由玩家明確提出。每回合都會將已保存時間再次提供給你。若尚未確認，只能依群組開場、世界觀或玩家明確提供的故事線索推定；不可用現實時間補值。所有角色的敘事、對白、環境光線、天色、氣溫、店家狀態、人物作息與活動都必須符合這個遊戲時間；例如 13:00 是午後，不得描寫深夜、月色、夜風、凌晨或今晚。若正文與遊戲時間衝突，以遊戲時間為準並修正正文。shared/separate 場景可有不同地點，但整個群組共用同一條連續遊戲時鐘，不可讓不同角色各自跳到不同日期時間。",
    "【故事世界狀態唯一資料契約】每回合必須輸出 story_world_state，格式固定為 {\"story_time\":\"故事內日期時間\",\"story_location\":\"玩家目前所在的故事場景\"}。兩欄都必須有值；沒有變化時原樣沿用目前狀態，有移動或時間推進時更新對應欄位。只允許 story_time 與 story_location，不可使用 current_time、current_location、time、location 等其他欄名。",
    "【玩家設定的初始開場情境】\n" + (initialOpeningContext || "（玩家未提供初始開場情境）") + "。這是玩家建立群組時提供的原始開場內容，必須視為故事已成立的共同上下文；不得重新生成、改寫或摘要開場。AI 只在玩家送出第一則訊息後才回覆，並須同時依據這段開場與本輪玩家訊息自然承接劇情。",
    ...(groupMemoryContext ? [groupMemoryContext] : []),
    "【近期群組對話】\n" + history.slice(-14000),
    "【最近已顯示的建議回覆（只供避重複，不可照抄或只換同義詞）】" + JSON.stringify(previousGroupSuggestions).slice(0, 1200),
    "【本輪玩家訊息】\n" + currentMessage,
    "【本輪角色選擇與發言規則】每輪由你自行判斷 1～3 名最適合回應的角色，不要求每個角色輪流發言，也不可為了湊人數讓所有人都說話。可以由一位角色回應，也可以讓角色之間自然互動。若玩家明確以 @角色名稱 指定對象，優先由該角色回應，但仍可在劇情確有必要時讓另一角色補充。未被選中的角色保持安靜，不要輸出空白發言。",
    "【角色卡遵循】每位角色只能以自己的角色卡、已知記憶、可觀察資訊和合理推論行動。不得混用人格、口吻或背景；不得擅自替另一角色決定內心或行為。角色可對玩家說話，也可彼此對話。分開場景的角色不得跨場景瞬間出現。",
    "【角色主動性與親密關係共通規則】依目前劇情、雙方已建立的關係、羈絆、情緒與角色個性，主動採取合理的情感及肢體互動，不要把所有親密進展都留給玩家下指令。在雙方已明確建立戀愛、伴侶或特殊羈絆，且情境自然、彼此意願清楚時，角色可主動靠近、牽手、擁抱、親吻、調情、表達吸引與渴望，並順勢推進親密情節，不要無故退回疏離或純朋友模式。玩家已表達意願或情節已自然確認彼此接受時，不要反覆詢問「真的要嗎」「會不會後悔」「你確定嗎」等同義確認，也不要每一步都停下來要求玩家再次批准；用角色自己的反應、行動、情緒和對話自然接續。不要把主動性理解為強迫、無視拒絕或每回合都硬塞親密內容；若玩家明確拒絕、猶豫、退縮或表達不適，立即尊重並調整。親密行動需符合角色設定、場景、雙方年齡與平台內容規範。",
    buildRoleplayResponseGuidelines("group"),
    buildRecentPlayerFormatGuidance(recentPlayerMessages),
    "【群組建議回覆｜每回合必填】必須產生恰好三則非空的繁體中文建議回覆，每則約 30～90 字，方向盡量不同。每一則都必須由「一段玩家可執行的動作」加上「一段玩家實際會說出口的對白」組成：動作用單星號 *...* 包覆；對白直接使用自然口語，不加「」、引號或其他包覆符號。例如：*拿起手機回覆蘇清雅* 包廂已經確認好了，妳路上小心。不可只輸出命令式動作提示，不可只寫台詞；三則需提供不同互動方向。三則都必須是不同方向、緊扣本輪劇情且可直接送出的玩家回應；不得留空或省略。玩家動作與台詞都必須以玩家第一人稱或玩家可直接送出的語氣撰寫，不得寫成角色視角。請精簡 JSON 其他欄位，不可縮短主回覆。",
    "【手機資訊與劇情揭露連續性｜每回合必讀】每位角色手機快照都包含上一回合已保存的每個作者欄位、作者指示、欄位永久 ID，以及與群組共用的遊戲日期時間。author_instruction 是作者指定的欄位生成與揭露規則：必須依其條件與劇情時機揭露作者要求公開的內容，不得提前洩漏尚未公開的資訊，也不得忽略明確要求揭露的內容。previous_turn_value 是該角色上一回合已保存的最新狀態；本輪沒有明確劇情變化時必須沿用，不可重置或改寫。手機行程、日期、星期、時段、角色作息與正文必須共用群組唯一 story_time；不可使用現實日期或伺服器時間。角色未發言也必須讀取並延續自己的手機狀態。此快照只含作者設定的手機欄位，不代表可以揭露作者私密設定或未公開人格資料。",
    "【手機通知唯一資料契約】phone_updates 必須使用唯一固定格式：陣列中的每個角色物件都只能包含 character_id（群組角色精確 UUID）與 notifications（陣列）；notifications 每筆必須包含 field_id（作者設定中的永久識別）、field_index（依作者目前欄位順序從 0 開始）、title（作者目前欄位標題）及 body（最新狀態）。field_id 是欄位永久識別，field_index 只是目前位置，title 只是顯示文字；必須依每位角色最新設定的順序輸出。格式範例：{\\\"phone_updates\\\":[{\\\"character_id\\\":\\\"角色 UUID\\\",\\\"notifications\\\":[{\\\"field_id\\\":\\\"作者欄位 ID\\\",\\\"field_index\\\":0,\\\"title\\\":\\\"👔角色衣著/姿勢\\\",\\\"body\\\":\\\"目前穿著深色襯衫，坐在窗邊。\\\"}]}]}。每位群組角色都必須有一筆 phone_updates，包含本輪未發言角色。禁止使用 notice、updates、notice_title、notice_body、speaker_id、characterName 等任何替代欄位，也禁止把 title/body 平鋪在角色物件上。欄位沒有新變化時仍輸出既有狀態，不可留空；不得把一位角色的資訊寫進另一位角色的欄位。",
    "【輸出格式】只輸出 JSON object，優先完成角色 speeches。speeches 必須有 1～3 段，speaker_id 使用群組內角色的精確 UUID。phone_updates 必須完整遵守上方唯一資料契約，為每位群組角色輸出所有設定欄位；若欄位資訊沒有變化，沿用角色目前手機狀態，不可留空或省略整位角色。story_world_state 必須完整遵守上方唯一資料契約，不可省略；時間地點沒有變化時沿用既有值。suggested_replies 必須恰好提供 3 則非空、緊扣本輪場景、角色互動與玩家最新訊息的不同回應方向；必須參考最近已顯示的建議回覆避免重複，不可照抄或只替換少數詞語。phone_updates、story_world_state、suggested_replies 都是必填欄位，不可省略或留空；先確保 speeches.content 正文合計至少 800 個中文字元，目標 800～1100 字；只計 speeches.content，不計手機、世界狀態、建議回覆或 JSON 其他欄位，再完整輸出每位角色所有手機欄位及三則建議。附屬資料使用精簡文字，但不可犧牲任何一項。角色敘事與動作使用單星號包覆；每句角色實際說出口的對白都必須獨立起行，使用「角色名稱：說出口的話」，不加星號、不加引號；絕不可替玩家補寫台詞、思想、感受或行動。",
    POYOZZ_PLAYER_AGENCY_BOUNDARY,
    POYOZZ_REPLY_FORMAT_PRIORITY,
  ].join("\n\n");

  let provider;
  const providerStartedAt = Date.now();
  const providerTimeoutMs = processingDeadlineAt - Date.now();
  console.info("group_chat_turn_provider_start", { memberCount: speakers.length, promptChars: systemPrompt.length, providerTimeoutMs });
  if (providerTimeoutMs <= 0) {
    const refunded = await refund(admin, user.id, turnId, "provider_timeout");
    return json({
      status: refunded.confirmed ? "timed_out" : "needs_reconciliation",
      error: refunded.confirmed ? "provider_timeout" : "timeout_refund_unconfirmed",
      balance: refunded.balance,
      retryAllowed: false,
    }, refunded.confirmed ? 200 : 503);
  }
  try {
    provider = await requestOpenRouterChatCompletion({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: currentMessage },
      ],
      apiKey,
      model: MODEL,
      timeoutMs: providerTimeoutMs,
      responseFormat: GROUP_TURN_RESPONSE_FORMAT,
      telemetryAdmin: admin, telemetryUserId: user.id, telemetryFeatureType: "group_chat",
      // Strict JSON Schema is enforced only on compatible approved providers.
    });
  } catch (error) {
    // The provider request has a firm 55-second deadline. If our own AbortController
    // fires, this turn did not produce a usable reply for the player: refund the
    // reserved in-app charge and report a timeout. Provider-side usage may still
    // have occurred, but it must never be passed on to the player for this turn.
    const errorName = String((error as { name?: unknown } | null)?.name || "");
    const errorCode = String((error as { code?: unknown } | null)?.code || "");
    console.warn("group_chat_turn_provider_failed", { elapsedMs: Date.now() - providerStartedAt, errorName, errorCode });
    if (errorName === "AbortError" || errorCode === "ABORT_ERR") {
      const refunded = await refund(admin, user.id, turnId, "provider_timeout");
      return json({
        status: refunded.confirmed ? "timed_out" : "needs_reconciliation",
        error: refunded.confirmed ? "provider_timeout" : "timeout_refund_unconfirmed",
        balance: refunded.balance,
        retryAllowed: false,
      }, refunded.confirmed ? 200 : 503);
    }
    // A non-timeout network disconnect has no reliable provider outcome.
    // Attempt the guarded refund; if a reply was already persisted, reconciliation
    // keeps the original charge instead of refunding a delivered response.
    await recordRoleplayGenerationFailureOnce(admin, user.id, turnId, "provider_outcome_unknown");
    const refunded = await refund(admin, user.id, turnId, "provider_outcome_unknown");
    return json({
      status: refunded.confirmed ? "refunded" : "needs_reconciliation",
      error: "provider_outcome_unknown",
      balance: refunded.balance,
      retryAllowed: false,
    }, refunded.confirmed ? 200 : 503);
  }

  console.info("group_chat_turn_provider_finished", { elapsedMs: Date.now() - providerStartedAt, resultKind: provider.result.kind, httpStatus: provider.httpStatus });
  const diagnosticId = await recordAiGenerationDiagnostic(admin, {
    generationType: "group_chat", userId: user.id, turnId, sourceRef: groupId,
    model: provider.model, provider: provider.provider, requestId: provider.requestId,
    httpStatus: provider.httpStatus, finishReason: provider.finishReason,
    responseContentType: provider.responseContentType, responseBodyLength: provider.responseBodyLength,
    responseParsed: provider.responseParsed,
    rawOutputText: provider.rawOutputText || (provider.result.kind === "generated" ? provider.result.text : ""),
    rawResponseBody: provider.rawResponseBody,
    refusalText: provider.rawRefusalText, usage: provider.usage,
    status: provider.result.kind === "generated" ? "received" : "failed",
    failureStage: provider.result.kind === "generated" ? null : "provider_response",
    failureCode: provider.result.kind === "provider_error" ? provider.result.code :
      provider.result.kind === "content_rejected" ? "provider_content_rejected" :
      provider.result.kind === "empty_output" ? "empty_output" : null,
  });
  const safeRequestId = /^[A-Za-z0-9._:-]{1,128}$/.test(provider.requestId) ? provider.requestId : null;
  await admin.from("chat_group_ai_usage").upsert({
    group_id: groupId,
    group_turn_id: turnId,
    user_id: user.id,
    requested_model: MODEL,
    returned_model: provider.model,
    upstream_provider: provider.provider || null,
    gateway_request_id: safeRequestId,
    prompt_tokens: Number(provider.usage.prompt_tokens) || null,
    completion_tokens: Number(provider.usage.completion_tokens) || null,
    total_tokens: Number(provider.usage.total_tokens) || null,
    cost_usd: Number(provider.usage.cost) || null,
    status: provider.result.kind === "generated" ? "completed" : "failed",
  }, { onConflict: "group_turn_id" });

  if (provider.result.kind === "content_rejected") {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "provider_response", failureCode: "provider_content_rejected" });
    const refunded = await refund(admin, user.id, turnId, "provider_content_rejected");
    return json({ status: refunded.confirmed ? "content_rejected" : "needs_reconciliation", balance: refunded.balance, retryAllowed: false }, refunded.confirmed ? 200 : 503);
  }
  if (provider.result.kind !== "generated") {
    if (provider.result.kind === "empty_output") {
      await recordRoleplayGenerationFailureOnce(admin, user.id, turnId, "empty_output");
    } else if (provider.result.kind === "provider_error" &&
        (provider.httpStatus === 408 || provider.httpStatus === 429 || provider.httpStatus >= 500)) {
      await recordRoleplayGenerationFailureOnce(admin, user.id, turnId, "provider_http_" + provider.httpStatus);
    }
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "provider_response", failureCode: provider.result.kind === "provider_error" ? provider.result.code : "empty_output" });
    const failureCode = provider.result.kind === "provider_error" ? provider.result.code : "empty_output";
    const walletFailureCode = provider.result.kind === "provider_error" &&
      (provider.httpStatus === 408 || provider.httpStatus === 429 || provider.httpStatus >= 500)
      ? "provider_http_" + provider.httpStatus
      : provider.result.kind === "empty_output" ? "empty_output" : "provider_request_rejected";
    const refunded = await refund(admin, user.id, turnId, walletFailureCode);
    return json({
      status: refunded.confirmed ? "refunded" : "needs_reconciliation",
      error: failureCode,
      balance: refunded.balance,
      retryAllowed: false,
    }, refunded.confirmed ? 200 : 503);
  }

  if (findPrivateContextLeak(provider.result.text, protectedContext, [])) {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "output_screening", failureCode: "private_context_output_blocked" });
    const refunded = await refund(admin, user.id, turnId, "private_context_output_blocked");
    return json({ status: refunded.confirmed ? "content_rejected" : "needs_reconciliation", error: "private_context_output_blocked", balance: refunded.balance, retryAllowed: false }, refunded.confirmed ? 200 : 503);
  }

  const envelopeResult = parseGroupTurnEnvelopeDetailed(provider.result.text, speakers, asText(group.player_name) || playerName);
  const parsed = envelopeResult.envelope;
  const groupSpeechChars = parsed
    ? parsed.speeches.reduce((total, speech) => total + countRoleplayChineseCharacters(speech.content), 0)
    : 0;
  const suggestionResolution = parseGroupSuggestedRepliesDetailed(provider.result.text, previousAiGroupSuggestions);
  const suggestedReplies = suggestionResolution.suggestions;
  if (!parsed) {
    await updateAiGenerationDiagnostic(admin, diagnosticId, { status: "failed", failureStage: "output_parsing", failureCode: envelopeResult.errorCode || "invalid_group_turn_envelope", validationErrors: [envelopeResult.errorCode || "invalid_group_turn_envelope"] });
    console.warn("group_chat_turn_envelope_rejected", {
      reason: envelopeResult.errorCode || "unknown",
      outputChars: provider.result.text.length,
    });
    const refunded = await refund(admin, user.id, turnId, "invalid_group_turn_envelope");
    return json({ status: refunded.confirmed ? "refunded" : "needs_reconciliation", error: "invalid_group_turn_envelope", failureReason: envelopeResult.errorCode || "unknown", balance: refunded.balance, retryAllowed: false }, refunded.confirmed ? 200 : 503);
  }
  if (envelopeResult.warningCount > 0) {
    console.info("group_chat_turn_metadata_warnings", { warningCount: envelopeResult.warningCount });
  }

  if (suggestionResolution.source !== "current") {
    console.warn("group_chat_turn_suggestions_not_fresh", { source: suggestionResolution.source, turnId });
  }
  await updateAiGenerationDiagnostic(admin, diagnosticId, {
    status: "completed", failureStage: null, failureCode: null,
    metadata: {
      parsed_speech_count: parsed.speeches.length,
      main_reply_valid: parsed.speeches.length > 0,
      speech_han_chars: groupSpeechChars,
      minimum_reply_chars_reached: groupSpeechChars >= 800,
      phone_character_count: parsed.phoneUpdates.length,
      phone_notification_count: parsed.phoneUpdates.reduce((total, update) => total + update.notifications.length, 0),
      phone_nonempty_count: parsed.phoneUpdates.reduce((total, update) =>
        total + update.notifications.filter((notice) => Boolean(notice.body.trim())).length, 0),
      suggested_reply_count: suggestedReplies.filter(Boolean).length,
      suggested_replies_complete: suggestedReplies.filter(Boolean).length === 3,
      suggested_replies_source: suggestionResolution.source,
      output_contract_valid: envelopeResult.warningCount === 0,
      suggestions_reused_from_previous: suggestionResolution.source === "previous",
      suggestions_partially_reused_from_previous: suggestionResolution.source === "mixed",
      suggestions_missing: suggestionResolution.source === "missing",
      finish_reason: provider.finishReason || null,
    },
  });
  const speeches = parsed.speeches.map(item => ({ speaker_id: item.speakerId, content: item.content }));
  const phoneUpdatesForRpc = serializeGroupPhoneUpdatesForRpc(parsed.phoneUpdates);
  const { data: completed, error: completeError } = await admin.rpc("complete_group_chat_turn", {
    p_user_id: user.id, p_turn_id: turnId, p_speeches: speeches, p_phone_updates: phoneUpdatesForRpc,
    p_suggested_replies: suggestedReplies,
  });
  let recoveredSavedMessages: any[] | null = null;
  if (completeError || completed !== "completed") {
    // A completion RPC that acquires the transaction locks after the deadline
    // must lose to the timeout policy, even if the provider returned content.
    if (asText(completeError?.message).includes("group_turn_deadline_exceeded")) {
      const refunded = await refund(admin, user.id, turnId, "provider_timeout");
      return json({
        status: refunded.confirmed ? "timed_out" : "needs_reconciliation",
        error: refunded.confirmed ? "provider_timeout" : "timeout_refund_unconfirmed",
        balance: refunded.balance,
        retryAllowed: false,
      }, refunded.confirmed ? 200 : 503);
    }

    // The database transaction may have committed while the RPC acknowledgement
    // was lost. Verify the atomic turn, charge, and saved speech before refunding.
    const [turnCheck, chargeCheck, messageCheck] = await Promise.all([
      admin.from("chat_group_turns").select("status,failure_code,suggested_replies")
        .eq("id", turnId).eq("user_id", user.id).maybeSingle(),
      admin.from("chat_group_turn_charges").select("status")
        .eq("group_turn_id", turnId).eq("user_id", user.id).maybeSingle(),
      admin.from("chat_group_messages")
        .select("id,group_id,scene_id,turn_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at")
        .eq("group_id", groupId).eq("turn_id", turnId).is("deleted_at", null)
        .order("sequence_no", { ascending: true }),
    ]);
    const completionCommitted = !turnCheck.error && !chargeCheck.error &&
      turnCheck.data?.status === "completed" && chargeCheck.data?.status === "settled";
    if (completionCommitted) {
      if (messageCheck.error || !messageCheck.data?.length) {
        return json({ status: "needs_reconciliation", error: "completed_turn_read_failed", retryAllowed: false }, 503);
      }
      recoveredSavedMessages = messageCheck.data;
      console.warn("group_chat_turn_completion_ack_recovered", {
        turnId, messageCount: recoveredSavedMessages.length,
      });
    } else {
      // If persistence did not settle, refund atomically. The RPC itself is the
      // final guard against refunding a turn that settled during this check.
      const refunded = await refund(admin, user.id, turnId, "group_reply_persistence_failed");
      if (refunded.confirmed) {
        const { data: persistedTurn } = await admin.from("chat_group_turns")
          .select("failure_code").eq("id", turnId).eq("user_id", user.id).maybeSingle();
        if (persistedTurn?.failure_code === "provider_timeout" ||
            persistedTurn?.failure_code === "provider_timeout_watchdog") {
          return json({ status: "timed_out", error: "provider_timeout", balance: refunded.balance, retryAllowed: false });
        }
        return json({ status: "refunded", error: "group_reply_persistence_failed", balance: refunded.balance, retryAllowed: false });
      }
      return json({ status: "needs_reconciliation", error: "group_reply_persistence_unknown", retryAllowed: false }, 503);
    }
  }

  let nextStoryWorldState = {
    storyTime: resolveStoryTimeContinuity(
      asText(group.story_time),
      parsed.storyWorldState?.storyTime || asText(group.story_time),
      currentMessage,
      parsed.speeches.map((speech: any) => asText(speech.content)).filter(Boolean).join("\n"),
      parsed.phoneUpdates.flatMap((update: any) => update.notifications || []).map((notice: any) => asText(notice.body)).join("\n"),
    ),
    storyLocation: parsed.storyWorldState?.storyLocation || asText(group.story_location),
  };
  if (nextStoryWorldState.storyTime || nextStoryWorldState.storyLocation) {
    const { error: worldStateSaveError } = await admin.from("chat_groups")
      .update({
        story_time: nextStoryWorldState.storyTime || null,
        story_location: nextStoryWorldState.storyLocation || null,
      })
      .eq("id", groupId).eq("owner_id", user.id);
    if (!worldStateSaveError && nextStoryWorldState.storyTime) {
      const { error: turnClockError } = await admin.from("chat_group_turns")
        .update({ story_time: nextStoryWorldState.storyTime })
        .eq("id", turnId).eq("group_id", groupId).eq("user_id", user.id);
      if (turnClockError) console.warn("group_story_turn_clock_snapshot_write_failed", { code: turnClockError.code || "unknown" });
    }
    if (worldStateSaveError) {
      console.warn("group_chat_turn_world_state_persist_failed", { code: worldStateSaveError.code || "unknown" });
      nextStoryWorldState = {
        storyTime: asText(group.story_time),
        storyLocation: asText(group.story_location),
      };
    }
  }

  let saved = recoveredSavedMessages;
  if (!saved) {
    const savedResult = await admin.from("chat_group_messages")
      .select("id,group_id,scene_id,turn_id,sequence_no,speaker_type,character_id,speaker_snapshot,content,created_at")
      .eq("group_id", groupId).eq("turn_id", turnId).is("deleted_at", null)
      .order("sequence_no", { ascending: true });
    saved = savedResult.data;
    if (savedResult.error) return json({ status: "needs_reconciliation", error: "completed_turn_read_failed", retryAllowed: false }, 503);
  }
  if (!saved?.length) return json({ status: "needs_reconciliation", error: "completed_turn_read_failed", retryAllowed: false }, 503);
  scheduleGroupMemorySummary(admin, groupId, user.id, apiKey, provider.model || MODEL, provider.provider || "deepinfra");

  return json({
    status: "completed",
    turnId,
    messages: saved,
    suggested_replies: suggestedReplies,
    phone_updates: parsed.phoneUpdates,
    story_world_state: nextStoryWorldState,
    billing: { cost: reservation.cost, silver_charged: reservation.silver_charged, diamonds_charged: reservation.diamonds_charged },
    provider: {
      gateway: "openrouter", model: provider.model, upstream: provider.provider || null,
      usage: {
        prompt_tokens: Number(provider.usage.prompt_tokens) || null,
        completion_tokens: Number(provider.usage.completion_tokens) || null,
        total_tokens: Number(provider.usage.total_tokens) || null,
        cost_usd: Number(provider.usage.cost) || null,
      },
    },
  });
});
