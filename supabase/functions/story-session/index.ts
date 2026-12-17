import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { buildStoryPhoneFieldConfigs, resolveStoryPhoneFieldTitle } from "../_shared/story-phone-fields.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

const isUuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

type InitialRoleplayStarter = { openingMessage: string; suggestedReplies: string[]; phoneContent: Array<{ field_id: string; body: string }> };

async function loadInitialRoleplayStarter(admin: any, characterId: string, authorId: string): Promise<InitialRoleplayStarter | null> {
  const { data, error } = await admin.rpc("get_character_ai_profile_for_chat", { p_character_id: characterId, p_author_id: authorId });
  if (error) { console.warn("Character initial roleplay profile unavailable:", error.message); return null; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const initial = (data as Record<string, unknown>).initial_roleplay;
  if (!initial || typeof initial !== "object" || Array.isArray(initial)) return null;
  const value = initial as Record<string, unknown>;
  const openingMessage = typeof value.opening_message === "string" ? value.opening_message.trim() : "";
  const suggestedReplies = Array.isArray(value.suggested_replies) ? value.suggested_replies.map((item) => typeof item === "string" ? item.trim() : "").filter(Boolean) : [];
  const phoneContent = Array.isArray(value.phone_content) ? value.phone_content.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const fieldId = typeof row.field_id === "string" ? row.field_id.trim() : "";
    const body = typeof row.body === "string" ? row.body.trim() : "";
    return fieldId && body ? [{ field_id: fieldId.slice(0, 120), body: body.slice(0, 600) }] : [];
  }).slice(0, 8) : [];
  return { openingMessage: openingMessage.slice(0, 2000), suggestedReplies: suggestedReplies.length === 15 ? suggestedReplies.slice(0, 15) : [], phoneContent };
}

async function persistInitialStoryPhoneState(admin: any, character: Record<string, unknown>, sessionId: string, userId: string, phoneContent: Array<{ field_id: string; body: string }>): Promise<void> {
  if (!phoneContent.length) return;
  const settings = character.phone_settings && typeof character.phone_settings === "object" && !Array.isArray(character.phone_settings) ? character.phone_settings as Record<string, unknown> : {};
  const configuredRows = Array.isArray(settings.noticePrompts) ? settings.noticePrompts : Array.isArray(settings.notices) ? settings.notices : [];
  const fields = buildStoryPhoneFieldConfigs(configuredRows);
  if (phoneContent.length !== fields.length || fields.some((field, index) =>
    phoneContent[index]?.field_id !== field.id || !String(phoneContent[index]?.body || "").trim())) return;
  const rows = fields.map((field, index) => ({
    session_id: sessionId,
    user_id: userId,
    character_id: String(character.id),
    field_index: index,
    field_id: field.id,
    title: resolveStoryPhoneFieldTitle(field.prompt, String(character.name || "角色"), "玩家"),
    body: phoneContent[index].body.slice(0, 600),
    source_turn_id: null,
    updated_at: new Date().toISOString(),
  }));
  if (!rows.length) return;
  const { error } = await admin.from("story_phone_states").upsert(rows, { onConflict: "session_id,field_index", ignoreDuplicates: true });
  if (error) throw new Error("initial_story_phone_state_persist_failed");
}
function chooseInitialSuggestedReplies(values: string[]): string[] {
  const pool = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [pool[index], pool[swapIndex]] = [pool[swapIndex], pool[index]];
  }
  return pool.slice(0, 3);
}
const stages = new Set([
  "hostile", "dislike", "wary", "first_meeting",
  "acquaintance", "close", "intimate", "special",
]);

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = request.headers.get("Authorization");
  if (!url || !anonKey || !serviceRoleKey) return json({ error: "server_not_configured" }, 503);
  if (!authorization?.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const characterId = body.characterId;
  const sessionId = body.sessionId;
  const originMode = body.originMode;
  const sourceEncounterSessionId = body.sourceEncounterSessionId ?? null;
  const affinityMode = body.affinityMode === "independent" ? "independent" : "shared";
  if (
    !isUuid(characterId) ||
    !isUuid(sessionId) ||
    !["fresh_story", "encounter_snapshot"].includes(String(originMode)) ||
    (originMode === "encounter_snapshot" && !isUuid(sourceEncounterSessionId)) ||
    (originMode === "fresh_story" && sourceEncounterSessionId !== null)
  ) return json({ error: "invalid_story_session_request" }, 400);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser();
  const user = authData?.user;
  if (authError || !user) return json({ error: "unauthorized" }, 401);

  const { data: active, error: activeError } = await userClient.rpc("account_is_active");
  if (activeError || active !== true) return json({ error: "account_not_active" }, 403);

  // A retry may only retrieve the exact Story session created for this owner/character.
  const { data: existingRow, error: existingError } = await admin
    .from("chat_sessions")
    .select("id,user_id,character_id,character_name,character_snapshot,session_data,chat_mode,deleted_at,updated_at")
    .eq("id", sessionId)
    .maybeSingle();
  if (existingError) return json({ error: "session_lookup_failed" }, 503);
  if (existingRow) {
    if (
      existingRow.user_id !== user.id ||
      existingRow.character_id !== characterId ||
      existingRow.chat_mode !== "story" ||
      existingRow.deleted_at !== null
    ) return json({ error: "session_id_conflict" }, 409);

    let existing = existingRow;
    // 只更新「完全尚未開始」的聊天室快照。已經有任何訊息的故事必須保留原始設定。
    const { count: messageCount, error: messageCountError } = await admin
      .from("chat_messages")
      .select("id", { count: "exact", head: true })
      .eq("session_id", sessionId)
      .is("deleted_at", null);
    if (messageCountError) return json({ error: "session_message_count_failed" }, 503);
    const sessionData = existing.session_data && typeof existing.session_data === "object" && !Array.isArray(existing.session_data)
      ? existing.session_data as Record<string, unknown>
      : {};
    if (messageCount === 0 && sessionData.hasUserMessage !== true) {
      const { data: canStart, error: accessError } = await userClient.rpc(
        "character_can_start_chat",
        { p_character_id: characterId },
      );
      if (accessError) return json({ error: "character_access_check_failed" }, 503);
      if (canStart !== true) return json({ error: "character_unavailable_for_story" }, 403);

      const { data: character, error: characterError } = await admin
        .from("characters")
        .select("id,author_id,name,title,gender,age,avatar_url,intro,race,style,tags,phone_settings,visibility,first_published_at,deleted_at,is_nsfw")
        .eq("id", characterId)
        .is("deleted_at", null)
        .maybeSingle();
      if (characterError) return json({ error: "character_lookup_failed" }, 503);
      if (!character) return json({ error: "character_unavailable_for_story" }, 403);

      const initialStarter = await loadInitialRoleplayStarter(admin, character.id, character.author_id);
      const { data: primaryIllustration, error: illustrationError } = await admin
        .from("character_illustrations")
        .select("storage_path")
        .eq("character_id", character.id)
        .eq("asset_type", "primary")
        .maybeSingle();
      if (illustrationError) return json({ error: "character_illustration_lookup_failed" }, 503);

      const storyQuery = admin.from("character_stories")
        .select("opening_message")
        .eq("character_id", characterId);
      const scopedStoryQuery = character.author_id === user.id
        ? storyQuery
        : storyQuery.eq("visibility", "public");
      const { data: characterStory, error: storyError } = await scopedStoryQuery
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (storyError) return json({ error: "character_story_lookup_failed" }, 503);

      const openingMessage = typeof characterStory?.opening_message === "string" && characterStory.opening_message.trim()
        ? characterStory.opening_message
        : (initialStarter?.openingMessage || "");
      const initialSuggestedReplies = Array.isArray(sessionData.initialSuggestedReplies) && sessionData.initialSuggestedReplies.length === 3
        ? sessionData.initialSuggestedReplies
        : chooseInitialSuggestedReplies(initialStarter?.suggestedReplies || []);
      try { await persistInitialStoryPhoneState(admin, character, sessionId, user.id, initialStarter?.phoneContent || []); }
      catch (error) { console.error("Story phone starter persistence failed:", error); return json({ error: "initial_story_phone_state_persist_failed" }, 503); }
      const refreshedSnapshot = {
        id: character.id,
        name: character.name,
        title: character.title || "",
        gender: character.gender || "ambiguous",
        age: character.age ?? "",
        image: primaryIllustration?.storage_path ? "" : (character.avatar_url || ""),
        imagePath: primaryIllustration?.storage_path || "",
        intro: character.intro || "",
        opening: openingMessage,
        race: character.race || "",
        style: character.style || "",
        phoneSettings: character.phone_settings || {},
        tags: Array.isArray(character.tags) ? character.tags : [],
        authorId: character.author_id,
        visibility: character.visibility,
        firstPublishedAt: character.first_published_at,
        deletedAt: character.deleted_at,
      };
      const { data: refreshedRow, error: refreshError } = await admin
        .from("chat_sessions")
        .update({
          character_snapshot: refreshedSnapshot,
          session_data: {
            ...sessionData,
            openingMessage: openingMessage
              ? { text: openingMessage, at: Date.now() }
              : null,
            ...(initialSuggestedReplies.length === 3 ? { initialSuggestedReplies } : {}),
          },
        })
        .eq("id", sessionId)
        .eq("user_id", user.id)
        .eq("updated_at", existing.updated_at)
        .is("deleted_at", null)
        .select("id,user_id,character_id,character_name,character_snapshot,session_data,chat_mode,deleted_at,updated_at")
        .maybeSingle();
      if (refreshError) return json({ error: "session_snapshot_refresh_failed" }, 503);
      // 若同時有另一個分頁開始聊天，樂觀鎖會阻止覆蓋；改讀取最新資料繼續。
      if (refreshedRow) {
        existing = refreshedRow;
      } else {
        const { data: latestRow, error: latestError } = await admin
          .from("chat_sessions")
          .select("id,user_id,character_id,character_name,character_snapshot,session_data,chat_mode,deleted_at,updated_at")
          .eq("id", sessionId)
          .eq("user_id", user.id)
          .is("deleted_at", null)
          .maybeSingle();
        if (latestError || !latestRow) return json({ error: "session_snapshot_refresh_conflict" }, 409);
        existing = latestRow;
      }
    }

    const { data: relationship, error: relationshipError } = await admin
      .from("story_relationship_states")
      .select("session_id")
      .eq("session_id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (relationshipError) return json({ error: "relationship_state_lookup_failed" }, 503);
    if (!relationship) return json({ error: "story_session_incomplete" }, 409);
    const { data: relationshipState, error: stateError } = await admin
      .from("story_relationship_states")
      .select("affinity,relationship_stage,relationship_status,origin_mode,source_encounter_session_id,imported_memories,updated_at")
      .eq("session_id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (stateError || !relationshipState) return json({ error: "relationship_state_lookup_failed" }, 503);
    return json({ session: existing, relationship: relationshipState, affinityMode: existing.session_data?.affinityMode === "independent" ? "independent" : "shared", idempotent: true });
  }

  // Run the existing role-access check under the caller JWT, not service_role.
  const { data: canStart, error: accessError } = await userClient.rpc(
    "character_can_start_chat",
    { p_character_id: characterId },
  );
  if (accessError) return json({ error: "character_access_check_failed" }, 503);
  if (canStart !== true) return json({ error: "character_unavailable_for_story" }, 403);

  const { data: character, error: characterError } = await admin
    .from("characters")
    .select("id,author_id,name,title,gender,age,avatar_url,intro,race,style,tags,phone_settings,visibility,first_published_at,deleted_at,is_nsfw")
    .eq("id", characterId)
    .is("deleted_at", null)
    .maybeSingle();
  if (characterError) return json({ error: "character_lookup_failed" }, 503);
  if (!character) return json({ error: "character_unavailable_for_story" }, 403);

  const initialStarter = await loadInitialRoleplayStarter(admin, character.id, character.author_id);

  // Prefer a stable private Storage path over embedding image bytes in every chat snapshot.
  const { data: primaryIllustration, error: illustrationError } = await admin
    .from("character_illustrations")
    .select("storage_path")
    .eq("character_id", character.id)
    .eq("asset_type", "primary")
    .maybeSingle();
  if (illustrationError) return json({ error: "character_illustration_lookup_failed" }, 503);

  // The opening line lives in character_stories, not characters. Read it on the
  // trusted server so a newly-created Story snapshot never depends on stale client
  // hydration (and so the opening can be persisted with the Story session).
  const storyQuery = admin.from("character_stories")
    .select("opening_message")
    .eq("character_id", characterId);
  // Only the author may snapshot a private story opening; other players receive
  // the latest public opening for this public character.
  const scopedStoryQuery = character.author_id === user.id
    ? storyQuery
    : storyQuery.eq("visibility", "public");
  const { data: characterStory, error: storyError } = await scopedStoryQuery
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (storyError) return json({ error: "character_story_lookup_failed" }, 503);

  const openingMessage = typeof characterStory?.opening_message === "string" && characterStory.opening_message.trim()
    ? characterStory.opening_message
    : (initialStarter?.openingMessage || "");
  const initialSuggestedReplies = chooseInitialSuggestedReplies(initialStarter?.suggestedReplies || []);

  const snapshot = {
    id: character.id,
    name: character.name,
    title: character.title || "",
    gender: character.gender || "ambiguous",
    age: character.age ?? "",
    image: primaryIllustration?.storage_path ? "" : (character.avatar_url || ""),
    imagePath: primaryIllustration?.storage_path || "",
    intro: character.intro || "",
    opening: openingMessage,
    race: character.race || "",
    style: character.style || "",
    phoneSettings: character.phone_settings || {},
    tags: Array.isArray(character.tags) ? character.tags : [],
    authorId: character.author_id,
    visibility: character.visibility,
    firstPublishedAt: character.first_published_at,
    deletedAt: character.deleted_at,
  };

  let affinity = 0;
  let relationshipStage = "first_meeting";
  let relationshipStatus = "single";
  let importedMemories: unknown[] = [];
  if (originMode === "encounter_snapshot") {
    // Do not trust a client-supplied source session ID. Check the active parent
    // before reading its settlement payload; the DB trigger rechecks under lock
    // when the new Story relationship row is inserted.
    const { data: sourceSession, error: sourceSessionError } = await admin
      .from("chat_sessions")
      .select("id")
      .eq("id", sourceEncounterSessionId)
      .eq("user_id", user.id)
      .eq("character_id", characterId)
      .is("deleted_at", null)
      .maybeSingle();
    if (sourceSessionError) return json({ error: "encounter_source_session_lookup_failed" }, 503);
    if (!sourceSession) return json({ error: "encounter_not_settled" }, 409);

    // Only a server-settled lifecycle result is eligible for carry-over.
    const { data: source, error: sourceError } = await admin
      .from("encounter_session_lifecycle")
      .select("session_id,user_id,character_id,status,settlement_result,settled_at")
      .eq("session_id", sourceEncounterSessionId)
      .maybeSingle();
    if (sourceError) return json({ error: "encounter_snapshot_lookup_failed" }, 503);
    if (
      !source ||
      source.user_id !== user.id ||
      source.character_id !== characterId ||
      source.status !== "settled" ||
      !source.settled_at
    ) return json({ error: "encounter_not_settled" }, 409);

    const result = source.settlement_result && typeof source.settlement_result === "object"
      ? source.settlement_result as Record<string, unknown>
      : {};
    const finalAffinity = result.final_affinity;
    const finalStage = result.relationship_stage;
    const memories = result.memories;
    if (
      !Number.isInteger(finalAffinity) ||
      Number(finalAffinity) < -100 ||
      Number(finalAffinity) > 100 ||
      typeof finalStage !== "string" ||
      !stages.has(finalStage) ||
      (memories !== undefined && !Array.isArray(memories))
    ) return json({ error: "encounter_settlement_result_incomplete" }, 409);
    affinity = Number(finalAffinity);
    relationshipStage = finalStage;
    importedMemories = Array.isArray(memories) ? memories : [];
    if (JSON.stringify(importedMemories).length > 20000) {
      return json({ error: "encounter_memories_too_large" }, 409);
    }
    const { data: sourceRelationship, error: sourceRelationshipError } = await admin
      .from("encounter_character_state").select("relationship_status")
      .eq("user_id", user.id).eq("character_id", character.id).maybeSingle();
    if (sourceRelationshipError) return json({ error: "encounter_relationship_status_lookup_failed" }, 503);
    relationshipStatus = String(sourceRelationship?.relationship_status || "single");
  }

  if (affinityMode === "shared") {
    const { data: sharedState, error: sharedStateError } = await admin.from("encounter_character_state")
      .select("affinity,relationship_stage,relationship_status").eq("user_id",user.id).eq("character_id",character.id).maybeSingle();
    if (sharedStateError) return json({ error: "shared_affinity_lookup_failed" }, 503);
    if (sharedState) { affinity=Number(sharedState.affinity||0); relationshipStage=String(sharedState.relationship_stage||"first_meeting"); relationshipStatus=String(sharedState.relationship_status||"single"); }
  }

  const { data: session, error: createError } = await admin.rpc(
    "create_story_session_with_relationship",
    {
      p_session_id: sessionId,
      p_user_id: user.id,
      p_character_id: character.id,
      p_character_name: character.name,
      p_character_snapshot: snapshot,
      p_origin_mode: originMode,
      p_source_encounter_session_id: sourceEncounterSessionId,
      p_affinity: affinity,
      p_relationship_stage: relationshipStage,
      p_imported_memories: importedMemories,
      p_relationship_status: relationshipStatus,
    },
  );
  if (createError || !session?.id || session.id !== sessionId) {
    console.error("Story session creation failed:", createError?.message || "invalid_rpc_result");
    return json({ error: "story_session_create_failed" }, 503);
  }
  try { await persistInitialStoryPhoneState(admin, character, sessionId, user.id, initialStarter?.phoneContent || []); }
  catch (error) { console.error("Story phone starter persistence failed:", error); return json({ error: "initial_story_phone_state_persist_failed" }, 503); }
  const { data: createdSessionMetadata, error: metadataReadError } = await admin.from("chat_sessions")
    .select("session_data").eq("id", sessionId).eq("user_id", user.id).eq("chat_mode", "story").maybeSingle();
  if (metadataReadError || !createdSessionMetadata) return json({ error: "story_affinity_mode_metadata_unavailable" }, 503);
  const existingSessionData = createdSessionMetadata.session_data && typeof createdSessionMetadata.session_data === "object" && !Array.isArray(createdSessionMetadata.session_data)
    ? createdSessionMetadata.session_data as Record<string, unknown> : {};
  const { error: affinityModeError } = await admin.from("chat_sessions").update({
    session_data: {
      ...existingSessionData,
      affinityMode,
      affinitySyncVersion: 1,
      ...(initialSuggestedReplies.length === 3 ? { initialSuggestedReplies } : {}),
      openingMessage: openingMessage ? { text: openingMessage, at: Date.now() } : null,
    },
  }).eq("id", sessionId).eq("user_id", user.id).eq("chat_mode", "story");
  if (affinityModeError) return json({ error: "story_affinity_mode_persistence_failed" }, 503);

  const { data: relationshipState, error: stateError } = await admin
    .from("story_relationship_states")
    .select("affinity,relationship_stage,relationship_status,origin_mode,source_encounter_session_id,imported_memories,updated_at")
    .eq("session_id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (stateError || !relationshipState) return json({ error: "relationship_state_lookup_failed" }, 503);

  const { data: refreshedSession, error: refreshedSessionError } = await admin.from("chat_sessions")
    .select("id,user_id,character_id,character_name,character_snapshot,session_data,chat_mode,status,created_at,updated_at")
    .eq("id", sessionId).eq("user_id", user.id).eq("chat_mode", "story").maybeSingle();
  if (refreshedSessionError || !refreshedSession) return json({ error: "story_session_final_read_failed" }, 503);
  return json({ session: refreshedSession, relationship: relationshipState, affinityMode, idempotent: false }, 201);
});
