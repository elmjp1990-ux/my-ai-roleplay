import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { deleteR2Object, getR2Object, putR2Object } from "../_shared/r2-memory-storage.ts";
import { recordAiGenerationCost } from "../_shared/ai-generation-cost-ledger.ts";
import { recordAiGenerationRaw } from "../_shared/ai-generation-raw-records.ts";

const headers = { "Content-Type": "application/json" };
const models = ["openai/gpt-image-2.5-sunburst", "openai/gpt-image-2.6-flare"];

const asRow = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const asText = (value: unknown, max = 500): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}
function extensionFor(contentType: string): string {
  if (contentType === "image/webp") return "webp";
  if (contentType === "image/jpeg") return "jpg";
  if (contentType === "image/png") return "png";
  throw new Error("image_output_type_unsupported");
}
function characterCue(snapshot: Record<string, unknown>): string {
  return [asText(snapshot.gender, 40), asText(snapshot.age, 30), asText(snapshot.race, 80),
    asText(snapshot.appearance, 240), asText(snapshot.intro, 320)].filter(Boolean).join("；");
}

async function buildPrompt(admin: any, job: any) {
  const names: string[] = [], cues: string[] = [], context: string[] = [];
  const selected = Array.isArray(job.selected_character_ids) ? job.selected_character_ids.filter(isUuid).slice(0, 4) : [];
  if (job.chat_type === "single") {
    const { data: session, error } = await admin.from("chat_sessions")
      .select("id,user_id,character_id,character_name,character_snapshot,session_data")
      .eq("id", job.chat_id).eq("user_id", job.owner_id).is("deleted_at", null).maybeSingle();
    if (error || !session) throw new Error("chat_session_not_found");
    const snapshot = asRow(session.character_snapshot), data = asRow(session.session_data);
    const characterId = String(session.character_id || "");
    if (selected.length !== 1 || selected[0] !== characterId) throw new Error("selected_character_not_in_chat");
    const name = asText(snapshot.name, 80) || asText(session.character_name, 80) || "故事角色";
    names.push(name);
    const cue = characterCue(snapshot); if (cue) cues.push(name + "：" + cue);
    const { data: messages, error: messageError } = await admin.from("chat_messages")
      .select("role,content").eq("session_id", job.chat_id).is("deleted_at", null)
      .order("created_at", { ascending: false }).limit(12);
    if (messageError) throw new Error("chat_history_unavailable");
    context.push(...(messages || []).reverse().map((m: any) =>
      (m.role === "user" ? "玩家" : name) + "：" + asText(m.content, 700)).filter((line: string) => !line.endsWith("：")));
    const scene = asText(data.scene || data.story_location, 180), time = asText(data.story_time, 120);
    if (scene) context.unshift("故事地點：" + scene);
    if (time) context.unshift("故事時間：" + time);
  } else if (job.chat_type === "group") {
    const { data: group, error } = await admin.from("chat_groups")
      .select("id,owner_id,name,world_background,scene_mode,story_time,story_location")
      .eq("id", job.chat_id).eq("owner_id", job.owner_id).is("archived_at", null).is("deleted_at", null).maybeSingle();
    if (error || !group) throw new Error("chat_group_not_found");
    const { data: members, error: memberError } = await admin.from("chat_group_members")
      .select("character_id,character_snapshot").eq("group_id", job.chat_id).order("position", { ascending: true });
    if (memberError) throw new Error("group_members_unavailable");
    const allowed = new Map<string, Record<string, unknown>>((members || []).map((m: any) =>
      [String(m.character_id), asRow(m.character_snapshot)] as [string, Record<string, unknown>]));
    if (!selected.length || selected.some((id: string) => !allowed.has(id))) throw new Error("selected_character_not_in_chat");
    for (const id of selected) {
      const snapshot = allowed.get(id) || {}, name = asText(snapshot.name, 80) || "角色";
      names.push(name); const cue = characterCue(snapshot); if (cue) cues.push(name + "：" + cue);
    }
    const { data: messages, error: messageError } = await admin.from("chat_group_messages")
      .select("speaker_type,speaker_snapshot,content").eq("group_id", job.chat_id).is("deleted_at", null)
      .order("created_at", { ascending: false }).limit(12);
    if (messageError) throw new Error("group_chat_history_unavailable");
    context.push(...(messages || []).reverse().map((m: any) => {
      const speaker = asRow(m.speaker_snapshot);
      return (m.speaker_type === "user" ? "玩家" : asText(speaker.name, 80) || "角色") + "：" + asText(m.content, 650);
    }).filter((line: string) => !line.endsWith("：")));
    for (const [label, value] of [["世界觀", group.world_background], ["故事時間", group.story_time],
      ["故事地點", group.story_location], ["場景模式", group.scene_mode]]) {
      const line = label + "：" + asText(value, 220); if (!line.endsWith("：")) context.unshift(line);
    }
  } else throw new Error("invalid_chat_type");
  if (!context.length) throw new Error("not_enough_story_context");
  return [
    "Create one highly detailed Korean-style polished semi-realistic digital painting (韓系精緻厚塗), with refined facial features, delicate layered brushwork, luminous skin shading, richly rendered hair and fabric, cinematic romantic lighting, sophisticated color grading, and emotionally expressive eyes. This art direction is mandatory.",
    job.custom_scene ? "Follow this player-requested scene and composition as the primary direction: " + asText(job.custom_scene, 1200) + ". Keep selected characters recognizable." : "Choose the most visually meaningful moment supported by the conversation below. Preserve character identity and relationships without inventing a different event.",
    "Characters: " + names.join("、") + ". Only depict these selected characters; do not add other characters from the conversation transcript.",
    cues.length ? "Character appearance cues from saved snapshots: " + cues.join("；") + ". Preserve these cues." : "",
    job.user_reference_path ? "Use the supplied player-avatar reference image only to preserve the player's facial identity and visual traits; depict the player naturally as part of the scene." : "",
    "Render a coherent scene with expressive faces, natural body language, atmospheric lighting and detailed environment.",
    "No lettering, captions, logos, watermarks, UI, collage panels or comic layout. Keep the depiction non-explicit and do not depict anyone as a minor.",
    "Conversation context (use as visual context only; do not render this text):\n" + context.join("\n").slice(-5200),
  ].filter(Boolean).join("\n\n");
}

async function cleanupTemporaryReference(admin: any, job: any): Promise<boolean> {
  const ownerId=String(job.owner_id||""),path=String(job.user_reference_path||"");
  if(!ownerId||!path)return true;
  const isTemporaryObject=path.startsWith(ownerId+"/tmp/");
  if(!isTemporaryObject&&!/^https:\/\//i.test(path))return true;
  try{
    // Uploaded files are deleted from R2; account-avatar URLs are only dereferenced.
    if(isTemporaryObject)await deleteR2Object(path);
    const {error}=await admin.from("memory_photo_generation_jobs").update({user_reference_path:null})
      .eq("request_id",job.request_id).eq("owner_id",ownerId).in("status",["succeeded","failed"]);
    if(error)throw error;
    return true;
  }catch(error){
    console.warn("temporary memory-photo reference cleanup will retry",String(error).slice(0,180));
    return false;
  }
}

async function cleanupTerminalTemporaryReferences(admin: any): Promise<void> {
  const {data:jobs,error}=await admin.from("memory_photo_generation_jobs")
    .select("request_id,owner_id,user_reference_path").in("status",["succeeded","failed"])
    .not("user_reference_path","is",null).limit(20);
  if(error)throw new Error("temporary_reference_cleanup_lookup_failed");
  for(const job of jobs||[])await cleanupTemporaryReference(admin,job);
}

async function cleanupAccountDeletionReferenceJobs(admin: any): Promise<void> {
  const { data: jobs, error } = await admin.rpc("claim_account_deletion_reference_cleanup_jobs", { p_limit: 10 });
  if (error) throw new Error("account_deletion_reference_cleanup_claim_failed");

  for (const job of jobs || []) {
    const ownerId = String(job.owner_id || "");
    const path = String(job.object_path || "");
    const leaseToken = String(job.lease_token || "");
    const leaseGeneration = Number(job.lease_generation);
    const validLease = isUuid(leaseToken) && Number.isSafeInteger(leaseGeneration) && leaseGeneration > 0;
    if (!validLease) {
      // Safe staged rollout: a worker deployed before the fencing migration must
      // not delete/acknowledge unfenced jobs or abort unrelated album work.
      console.warn("account_deletion_reference_cleanup_fencing_not_ready");
      return;
    }

    const validOwner = isUuid(ownerId);
    const validPath = validOwner &&
      new RegExp("^" + ownerId + "/tmp/[A-Za-z0-9][A-Za-z0-9._/-]*$").test(path) && path.length <= 1024 &&
      !/(^|\/)\.\.?($|\/)/.test(path) &&
      !path.includes("//");

    if (!validPath) {
      const { data: failed, error: failError } = await admin.rpc("fail_account_deletion_reference_cleanup_job", {
        p_job_id: job.id, p_lease_token: leaseToken, p_lease_generation: leaseGeneration,
        p_error_code: "reference_path_unrecognized",
      });
      if (failError || failed !== true) throw new Error("reference_cleanup_quarantine_report_not_confirmed");
      continue;
    }

    try {
      // DeleteObject is idempotent. Lease token + generation fence stale
      // workers from acknowledging a job reclaimed by a newer invocation.
      await deleteR2Object(path);
      const { data: completed, error: completeError } = await admin.rpc(
        "complete_account_deletion_reference_cleanup_job",
        { p_job_id: job.id, p_lease_token: leaseToken, p_lease_generation: leaseGeneration },
      );
      if (completeError || completed !== true) throw new Error("reference_cleanup_completion_not_confirmed");
    } catch (error) {
      const code = error instanceof Error ? error.message : "r2_reference_delete_failed";
      const { data: failed, error: failError } = await admin.rpc("fail_account_deletion_reference_cleanup_job", {
        p_job_id: job.id, p_lease_token: leaseToken, p_lease_generation: leaseGeneration,
        p_error_code: code,
      });
      if (failError || failed !== true) throw new Error("reference_cleanup_failure_report_not_confirmed");
    }
  }
}

async function runOne(admin: any) {
  await cleanupAccountDeletionReferenceJobs(admin);
  await cleanupTerminalTemporaryReferences(admin);
  const { data: claimed, error: claimError } = await admin.rpc("claim_memory_photo_generation_job");
  if (claimError) throw new Error("job_claim_failed:" + claimError.message);
  const job = Array.isArray(claimed) ? claimed[0] : null;
  if (!job) return { processed: false };
  const requestId = String(job.request_id), modelIndex = Number(job.model_index);
  const model = models[modelIndex];
  let stage = "preflight";
  let aiGenerationId = "", aiProviderRecordWritten = false, promptForArchive = "", providerStartedAt = 0;
  try {
    if (!model) throw new Error("image_model_index_invalid");
    // A previous invocation may have inserted the metadata row and then died
    // before settling the charge. Recover that durable image instead of
    // generating a second one under the same idempotency key.
    const { data: existingPhoto, error: existingPhotoError } = await admin.from("chat_memory_photos")
      .select("id,storage_path").eq("id", requestId).eq("owner_id", job.owner_id).maybeSingle();
    if (existingPhotoError) throw new Error("memory_photo_recovery_lookup_failed:" + existingPhotoError.message);
    if (existingPhoto) {
      const { error: recoveredCompleteError } = await admin.rpc("complete_memory_photo_generation_job", {
        p_request_id: requestId, p_photo_id: existingPhoto.id,
      });
      if (recoveredCompleteError) {
        const { data: recoveredJob, error: recoveredJobError } = await admin.from("memory_photo_generation_jobs")
          .select("status,photo_id").eq("request_id", requestId).eq("owner_id", job.owner_id).maybeSingle();
        if (recoveredJobError || recoveredJob?.status !== "succeeded" || recoveredJob.photo_id !== existingPhoto.id) {
          throw new Error("memory_photo_recovery_settlement_unknown");
        }
      }
      await cleanupTemporaryReference(admin,job);
      return { processed: true, status: "succeeded", request_id: requestId, recovered_existing_photo: true };
    }
    const apiKey = Deno.env.get("OPENROUTER_API_KEY");
    if (!apiKey) throw new Error("openrouter_key_missing");
    const prompt = await buildPrompt(admin, job);
    promptForArchive = prompt;
    const body: Record<string, unknown> = { model, prompt, resolution: "1K", aspect_ratio: "3:4", n: 1, response_format: "b64_json" };
    aiGenerationId = crypto.randomUUID();
    if (job.user_reference_path) {
      const referencePath = String(job.user_reference_path);
      if (referencePath.startsWith("https://")) {
        body.input_references = [{ type: "image_url", image_url: { url: referencePath } }];
      } else {
        const reference = await getR2Object(referencePath);
        if (reference.body.byteLength > 750 * 1024) throw new Error("user_reference_too_large");
        body.input_references = [{ type: "image_url", image_url: { url: "data:" + reference.contentType + ";base64," + encodeBase64(reference.body) } }];
      }
    }
    stage = "provider_request";
    providerStartedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 135_000);
    let payload: Record<string, unknown>;
    try {
      let response: Response;
      try {
        response = await fetch("https://openrouter.ai/api/v1/images", {
          method: "POST",
          headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", "X-Title": "POYOZZ" },
          body: JSON.stringify(body), signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        throw new Error("image_provider_transport_error:" + (error instanceof Error ? error.message : "network_failure"));
      }
      stage = "provider_response";
      payload = asRow(await response.json().catch(() => ({})));
      const imageArchivePayload = { ...payload, data: Array.isArray(payload.data) ? payload.data.map((item: unknown) => { const row = asRow(item); const { b64_json, ...safeFields } = row; return safeFields; }) : payload.data };
      await Promise.all([
        recordAiGenerationCost(admin, { generationId: aiGenerationId, featureType: "memory_photo_generation", userId: job.owner_id, provider: asText(payload.provider) || "openrouter", model, providerRequestId: response.headers.get("x-request-id") || asText(payload.id) || requestId, inputTokens: asRow(payload.usage).prompt_tokens as number | null, outputTokens: asRow(payload.usage).completion_tokens as number | null, totalTokens: asRow(payload.usage).total_tokens as number | null, costUsd: asRow(payload.usage).cost as number | null, status: response.ok ? "success" : "failed", billingStatus: asRow(payload.usage).cost == null ? "pending" : "confirmed", durationMs: Date.now() - providerStartedAt, errorCode: response.ok ? null : "image_provider_http_" + response.status, metadata: { response_format: "b64_json", job_id: requestId, http_status: response.status } }),
        recordAiGenerationRaw(admin, { generationId: aiGenerationId, featureType: "memory_photo_generation", userId: job.owner_id, provider: asText(payload.provider) || "openrouter", model, providerRequestId: response.headers.get("x-request-id") || asText(payload.id) || requestId, requestPrompt: prompt, rawResponseBody: JSON.stringify(imageArchivePayload), status: response.ok ? "success" : "failed", errorCode: response.ok ? null : "image_provider_http_" + response.status }),
      ]);
      aiProviderRecordWritten = true;
      if (!response.ok) {
        const providerError = asRow(payload.error);
        throw new Error("image_provider_error:" + response.status + ":" + asText(providerError.message || providerError.code, 180));
      }
    } finally { clearTimeout(timeout); }
    stage = "image_decode";
    const data = Array.isArray(payload.data) ? asRow(payload.data[0]) : {};
    if (typeof data.b64_json !== "string" || !data.b64_json) throw new Error("image_provider_returned_no_base64_data");
    const bytes = decodeBase64(data.b64_json);
    if (!bytes.byteLength || bytes.byteLength > 10 * 1024 * 1024) throw new Error("image_size_out_of_range");
    const contentType = asText(data.media_type, 80) || "image/png";
    // Derive the photo ID from the idempotency key. If a worker is terminated
    // after R2 upload or metadata insert, its lease retry reuses the same object
    // key and row instead of creating orphaned duplicate images.
    const photoId = requestId, objectPrefix = job.owner_id + "/" + job.chat_type + "/" + job.chat_id + "/" + photoId;
    const path = objectPrefix + "." + extensionFor(contentType);
    // No metadata row exists for this request, so any alternate extension is
    // an orphan from an interrupted earlier upload and can be safely removed.
    for (const extension of ["png", "jpg", "webp"]) {
      const oldPath = objectPrefix + "." + extension;
      if (oldPath !== path) await deleteR2Object(oldPath).catch(() => undefined);
    }
    stage = "r2_upload";
    await putR2Object(path, bytes, contentType);
    const reportedCost = Number(asRow(payload.usage).cost);
    const cost = Number.isFinite(reportedCost) ? reportedCost : null;
    let { data: photo, error: insertError } = await admin.from("chat_memory_photos").insert({
      id: photoId, owner_id: job.owner_id, chat_type: job.chat_type, storage_path: path, caption: "回憶快照",
      generation_model: model, generation_cost_usd: cost,
      session_id: job.chat_type === "single" ? job.chat_id : null,
      group_id: job.chat_type === "group" ? job.chat_id : null,
    }).select("id").single();
    if (insertError || !photo) {
      const { data: recoveredPhoto } = await admin.from("chat_memory_photos").select("id")
        .eq("id", photoId).eq("owner_id", job.owner_id).maybeSingle();
      if (!recoveredPhoto) { await deleteR2Object(path).catch(() => undefined); throw new Error("memory_photo_record_create_failed"); }
      photo = recoveredPhoto;
    }
    const { error: completeError } = await admin.rpc("complete_memory_photo_generation_job", { p_request_id: requestId, p_photo_id: photo.id });
    if (completeError) {
      const { data: recoveredJob, error: recoveryError } = await admin.from("memory_photo_generation_jobs")
        .select("status,photo_id").eq("request_id", requestId).eq("owner_id", job.owner_id).maybeSingle();
      if (recoveredJob?.status !== "succeeded" || recoveredJob.photo_id !== photo.id) {
        // If the read itself failed, the settlement outcome is unknown. Keep
        // the image and metadata intact; a later lease recovery can reconcile it.
        if (recoveryError) throw new Error("memory_photo_charge_settlement_outcome_unknown:" + recoveryError.message);
        await admin.from("chat_memory_photos").delete().eq("id", photo.id).eq("owner_id", job.owner_id);
        await deleteR2Object(path).catch(() => undefined);
        throw new Error("memory_photo_charge_settlement_failed");
      }
    }
    await cleanupTemporaryReference(admin,job);
    return { processed: true, status: "succeeded", request_id: requestId, model, image_bytes: bytes.byteLength, cost_usd: cost };
  } catch (error) {
    if (stage === "provider_request" && !aiProviderRecordWritten) {
      const errorName = error instanceof Error ? error.name : "";
      const timeoutError = errorName === "AbortError";
      const failureCode = timeoutError ? "provider_timeout" : "image_provider_transport_or_request_failed";
      await Promise.all([
        recordAiGenerationCost(admin, { generationId: aiGenerationId, featureType: "memory_photo_generation", userId: job.owner_id, provider: "openrouter", model: model || "unknown", status: timeoutError ? "timeout" : "failed", billingStatus: "pending", durationMs: Date.now() - providerStartedAt, errorCode: failureCode, metadata: { response_received: false, job_id: requestId } }),
        recordAiGenerationRaw(admin, { generationId: aiGenerationId, featureType: "memory_photo_generation", userId: job.owner_id, provider: "openrouter", model: model || "unknown", requestPrompt: promptForArchive, status: timeoutError ? "timeout" : "failed", errorCode: failureCode }),
      ]);
      aiProviderRecordWritten = true;
    }
    const errorName = error instanceof Error ? error.name : "";
    const message = (error instanceof Error ? error.message : "unknown_worker_error").slice(0, 240);
    const retry = modelIndex === 0 && (
      message.startsWith("image_provider_error:") || message.startsWith("image_provider_transport_error:") || errorName === "AbortError" ||
      message.includes("image_provider_returned_no_base64_data") ||
      message.includes("image_output_type_unsupported") || message.includes("image_size_out_of_range")
    );
    const { error: recordError } = await admin.rpc("record_memory_photo_generation_attempt", {
      p_request_id: requestId, p_model_index: modelIndex,
      p_attempt: { model: model || "unknown", stage, error: message },
      p_retry: retry, p_error_code: retry ? null : message,
    });
    if (recordError) throw new Error("job_failure_record_failed:" + recordError.message);
    if (!retry) await cleanupTemporaryReference(admin,job);
    console.error("memory photo generation attempt failed", JSON.stringify({ request_id: requestId, model: model || "unknown", stage, error: message }));
    return { processed: true, status: retry ? "queued" : "failed", request_id: requestId, model, stage, error: message };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers });
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!serviceRoleKey || req.headers.get("Authorization") !== "Bearer " + serviceRoleKey) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers });
  }
  const url = Deno.env.get("SUPABASE_URL");
  if (!url) return new Response(JSON.stringify({ error: "supabase_url_missing" }), { status: 500, headers });
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    return new Response(JSON.stringify(await runOne(admin)), { status: 200, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown_worker_error";
    return new Response(JSON.stringify({ error: message.slice(0, 300) }), { status: 500, headers });
  }
});
