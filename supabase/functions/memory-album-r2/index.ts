import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { deleteR2Object, putR2Object, signR2ReadUrl } from "../_shared/r2-memory-storage.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const asText = (value: unknown, max = 500): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const asRow = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function characterVisualCue(snapshot: Record<string, unknown>): string {
  return [
    asText(snapshot.gender, 40),
    asText(snapshot.age, 30),
    asText(snapshot.race, 80),
    asText(snapshot.appearance, 240),
    asText(snapshot.intro, 320),
  ].filter(Boolean).join("；");
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function imageExtension(contentType: string): string {
  if (contentType === "image/webp") return "webp";
  if (contentType === "image/jpeg") return "jpg";
  if (contentType === "image/png") return "png";
  throw new Error("image_output_type_unsupported");
}

async function authenticate(req: Request) {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!url || !serviceKey || !token) throw new Error("unauthorized");
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new Error("unauthorized");
  const { data: deletionRequest, error: deletionError } = await admin.from("account_deletion_requests")
    .select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (deletionError) throw new Error("account_status_unavailable");
  if (deletionRequest) throw new Error("account_deletion_pending");
  return { admin, user: data.user };
}

async function signPhotoUrls(admin: any, userId: string, paths: string[]) {
  const safePaths = [...new Set(paths)].filter((path) =>
    typeof path === "string" && path.startsWith(userId + "/") && path.length <= 500
  ).slice(0, 20);
  if (!safePaths.length) return {};
  const now = new Date().toISOString();
  const { data: rows, error } = await admin.from("chat_memory_photos")
    .select("id,storage_path,chat_type,session_id,group_id,generation_model")
    .eq("owner_id", userId).in("storage_path", safePaths)
    .eq("status", "active").is("deleted_at", null).gt("expires_at", now);
  if (error) throw new Error("memory_photo_metadata_unavailable");

  const sessions = (rows || []).filter((row: any) => row.chat_type === "single").map((row: any) => row.session_id).filter(Boolean);
  const groups = (rows || []).filter((row: any) => row.chat_type === "group").map((row: any) => row.group_id).filter(Boolean);
  const [sessionResult, groupResult] = await Promise.all([
    sessions.length ? admin.from("chat_sessions").select("id").eq("user_id", userId).is("deleted_at", null).in("id", sessions) : Promise.resolve({ data: [], error: null }),
    groups.length ? admin.from("chat_groups").select("id").eq("owner_id", userId).is("archived_at", null).is("deleted_at", null).in("id", groups) : Promise.resolve({ data: [], error: null }),
  ]);
  if (sessionResult.error || groupResult.error) throw new Error("memory_photo_parent_check_failed");
  const activeSessions = new Set((sessionResult.data || []).map((row: any) => row.id));
  const activeGroups = new Set((groupResult.data || []).map((row: any) => row.id));
  const urls: Record<string, string> = {};
  await Promise.all((rows || []).map(async (row: any) => {
    const parentActive = row.chat_type === "single"
      ? activeSessions.has(row.session_id)
      : activeGroups.has(row.group_id);
    if (!parentActive) return;
    // Only new AI-generated R2 objects are supported. Legacy Supabase Storage
    // uploads were test-only and are intentionally not part of the new album.
    if (row.generation_model) {
      urls[row.storage_path] = await signR2ReadUrl(row.storage_path, 300);
    }
  }));
  return urls;
}

async function buildGenerationPrompt(admin: any, userId: string, chatType: string, chatId: string, options: Record<string, unknown> = {}) {
  let characterNames: string[] = [];
  let visualCues: string[] = [];
  let contextLines: string[] = [];
  const selectedIds = Array.isArray(options.selected_character_ids)
    ? (options.selected_character_ids as unknown[]).filter(isUuid).slice(0,4) as string[] : [];
  if (chatType === "single") {
    const { data: session, error } = await admin.from("chat_sessions")
      .select("id,user_id,character_id,character_name,character_snapshot,session_data")
      .eq("id",chatId).eq("user_id",userId).is("deleted_at",null).maybeSingle();
    if(error||!session) throw new Error("chat_session_not_found");
    const snapshot=asRow(session.character_snapshot), sessionData=asRow(session.session_data);
    const roleId=String(session.character_id||"");
    if(selectedIds.length && (selectedIds.length!==1 || selectedIds[0]!==roleId)) throw new Error("selected_character_not_in_chat");
    characterNames=[asText(snapshot.name,80)||asText(session.character_name,80)||"故事角色"];
    const cue=characterVisualCue(snapshot); if(cue)visualCues.push(characterNames[0]+"："+cue);
    const {data:messages,error:messageError}=await admin.from("chat_messages").select("role,content,created_at")
      .eq("session_id",chatId).is("deleted_at",null).order("created_at",{ascending:false}).limit(12);
    if(messageError)throw new Error("chat_history_unavailable");
    contextLines=(messages||[]).reverse().map((m:any)=>(m.role==="user"?"玩家":characterNames[0])+"："+asText(m.content,700)).filter((x:string)=>!x.endsWith("："));
    const scene=asText(sessionData.scene||sessionData.story_location,180);if(scene)contextLines.unshift("故事地點："+scene);
    const storyTime=asText(sessionData.story_time,120);if(storyTime)contextLines.unshift("故事時間："+storyTime);
  } else if(chatType==="group") {
    const {data:group,error:groupError}=await admin.from("chat_groups").select("id,owner_id,name,world_background,scene_mode,story_time,story_location,archived_at,deleted_at")
      .eq("id",chatId).eq("owner_id",userId).is("archived_at",null).is("deleted_at",null).maybeSingle();
    if(groupError||!group)throw new Error("chat_group_not_found");
    const {data:members,error:memberError}=await admin.from("chat_group_members")
      .select("character_id,character_snapshot").eq("group_id",chatId).order("position",{ascending:true});
    if(memberError)throw new Error("group_members_unavailable");
    const allowed=new Map<string,Record<string,unknown>>((members||[]).map((m:any)=>[String(m.character_id),asRow(m.character_snapshot)] as [string,Record<string,unknown>]));
    const chosen=selectedIds.length?selectedIds:[...allowed.keys()];
    if(!chosen.length||chosen.some(id=>!allowed.has(id)))throw new Error("selected_character_not_in_chat");
    for(const id of chosen){const snap=allowed.get(id)||{};const name=asText(snap.name,80)||"角色";characterNames.push(name);const cue=characterVisualCue(snap);if(cue)visualCues.push(name+"："+cue);}
    const {data:messages,error:messagesError}=await admin.from("chat_group_messages")
      .select("speaker_type,speaker_snapshot,content,created_at").eq("group_id",chatId).is("deleted_at",null)
      .order("created_at",{ascending:false}).limit(12);
    if(messagesError)throw new Error("group_chat_history_unavailable");
    contextLines=(messages||[]).reverse().map((m:any)=>{
      const speaker=asRow(m.speaker_snapshot),name=m.speaker_type==="user"?"玩家":asText(speaker.name,80)||"角色";
      return name+"："+asText(m.content,650);
    }).filter((x:string)=>!x.endsWith("："));
    const groupContext=[
      ["世界觀",group.world_background],["故事時間",group.story_time],
      ["故事地點",group.story_location],["場景模式",group.scene_mode],
    ].map(([label,value])=>label+"："+asText(value,220)).filter((line)=>!line.endsWith("："));
    contextLines=[...groupContext,...contextLines];
  } else throw new Error("invalid_chat_type");
  if(!contextLines.length)throw new Error("not_enough_story_context");
  const customScene=asText(options.custom_scene,1200);
  return [
    "Create one highly detailed Korean-style polished semi-realistic digital painting (韓系精緻厚塗), with refined facial features, delicate layered brushwork, luminous skin shading, richly rendered hair and fabric, cinematic romantic lighting, sophisticated color grading, and emotionally expressive eyes. This art direction is mandatory.",
    customScene ? "Follow this player-requested scene and composition as the primary direction: "+customScene+". Keep selected characters recognizable." : "Choose the most visually meaningful moment supported by the conversation below. Preserve character identity and relationships without inventing a different event.",
    "Characters: "+characterNames.join("、")+". Only depict these selected characters; do not add other characters from the conversation transcript.",
    visualCues.length ? "Character appearance cues from saved snapshots: "+visualCues.join("；")+". Preserve these cues." : "",
    options.has_user_reference ? "Use the supplied player-avatar reference image only to preserve the player's facial identity and visual traits; depict the player naturally as part of the scene." : "",
    "Render a coherent scene with expressive faces, natural body language, atmospheric lighting and detailed environment.",
    "No lettering, captions, logos, watermarks, UI, collage panels or comic layout. Keep the depiction non-explicit and do not depict anyone as a minor.",
    "Conversation context (use as visual context only; do not render this text):\n"+contextLines.join("\n").slice(-5200)
  ].join("\n\n");
}

async function startMemoryPhotoGeneration(admin: any, userId: string, body: Record<string, unknown>) {
  const requestId=body.request_id;
  if(!isUuid(requestId))throw new Error("invalid_generation_request_id");
  const chatType=asText(body.chat_type,12),chatId=body.chat_id;
  if(!isUuid(chatId)||!["single","group"].includes(chatType))throw new Error("invalid_chat_scope");
  const selected=Array.isArray(body.selected_character_ids)?body.selected_character_ids.filter(isUuid).slice(0,4) as string[]:[];
  if(!selected.length)throw new Error("selected_character_required");
  const customScene=asText(body.custom_scene,1200);
  const reference=asText(body.user_reference,7*1024*1024);
  let referencePath:string|null=null;
  if(reference){
    let bytes:Uint8Array,contentType="";
    const dataMatch=reference.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i);
    if(dataMatch){contentType=dataMatch[1].toLowerCase();bytes=decodeBase64(dataMatch[2]);}
    else if(/^https:\/\//i.test(reference)){
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
      try{
        const response=await fetch(reference,{signal:controller.signal,redirect:"error"});
        if(!response.ok)throw new Error("user_reference_fetch_failed");
        contentType=(response.headers.get("content-type")||"").split(";")[0].toLowerCase();
        if(!["image/png","image/jpeg","image/webp"].includes(contentType))throw new Error("invalid_user_reference_type");
        const declared=Number(response.headers.get("content-length")||0);
        if(declared>4*1024*1024)throw new Error("user_reference_too_large");
        bytes=new Uint8Array(await response.arrayBuffer());
      }finally{clearTimeout(timeout);}
    }else throw new Error("invalid_user_reference");
    if(!bytes!.byteLength||bytes!.byteLength>4*1024*1024)throw new Error("user_reference_too_large");
    const ext=contentType==="image/png"?"png":contentType==="image/webp"?"webp":"jpg";
    referencePath=userId+"/tmp/"+requestId+"."+ext;
    await putR2Object(referencePath,bytes!,contentType);
  }
  const {data:queued,error}=await admin.rpc("enqueue_memory_photo_generation",{
    p_user_id:userId,p_request_id:requestId,p_chat_type:chatType,p_chat_id:chatId,
    p_selected_character_ids:selected,p_custom_scene:customScene,p_user_reference_path:referencePath
  });
  if(error){if(referencePath)await deleteR2Object(referencePath).catch(()=>undefined);throw new Error("generation_enqueue_failed:"+asText(error.message,160));}
  if(queued?.status==="generated"||queued?.status==="succeeded"){
    if(referencePath)await deleteR2Object(referencePath).catch(()=>undefined);
  }
  return {request_id:requestId,status:queued?.status||"queued",replayed:!!queued?.replayed,cost:20};
}

async function getMemoryPhotoGenerationStatus(admin:any,userId:string,requestId:unknown){
  if(!isUuid(requestId))throw new Error("invalid_generation_request_id");
  const {data:job,error}=await admin.rpc("get_memory_photo_generation_job",{p_user_id:userId,p_request_id:requestId});
  if(error)throw new Error("generation_status_unavailable");
  if(!job)throw new Error("generation_job_not_found");
  if(job.status==="succeeded"&&job.photo_id){
    const {data:photo,error:photoError}=await admin.from("chat_memory_photos")
      .select("id,owner_id,chat_type,session_id,group_id,storage_path,caption,created_at,expires_at,status")
      .eq("id",job.photo_id).eq("owner_id",userId).maybeSingle();
    if(photoError||!photo)throw new Error("generated_photo_unavailable");
    const urls=await signPhotoUrls(admin,userId,[photo.storage_path]);
    return { ...job, photo:{...photo,image_url:urls[photo.storage_path]||null} };
  }
  return job;
}
async function generateMemoryPhoto(admin: any, userId: string, chatType: string, chatId: string, options: Record<string, unknown> = {}) {
  const apiKey=Deno.env.get("OPENROUTER_API_KEY");if(!apiKey)throw new Error("openrouter_key_missing");
  const requestId=options.request_id;
  if(!isUuid(requestId))throw new Error("invalid_generation_request_id");
  const reference=asText(options.user_reference,7*1024*1024);
  if(reference && !(/^data:image\/(?:png|jpeg|webp);base64,/i.test(reference) || /^https:\/\//i.test(reference)))throw new Error("invalid_user_reference");
  const {data:charge,error:chargeError}=await admin.rpc("begin_memory_photo_generation",{
    p_user_id:userId,p_request_id:requestId,p_chat_type:chatType,p_chat_id:chatId
  });
  if(chargeError)throw new Error("wallet_charge_failed:"+asText(chargeError.message,160));
  if(charge?.status==="generated"){
    if(!charge.photo_id)throw new Error("generation_already_settled_photo_missing");
    const {data:existing}=await admin.from("chat_memory_photos").select("id,owner_id,chat_type,session_id,group_id,storage_path,caption,created_at,expires_at,status")
      .eq("id",charge.photo_id).eq("owner_id",userId).maybeSingle();
    if(existing)return {photo:existing,replayed:true};
    throw new Error("generation_already_settled_photo_missing");
  }
  if(charge?.status==="refunded")throw new Error("generation_request_already_refunded");
  if(charge?.replayed && charge?.status==="charged")throw new Error("generation_request_in_progress");
  let storedPath:string|null=null;
  try {
    const prompt=await buildGenerationPrompt(admin,userId,chatType,chatId,{
      custom_scene:options.custom_scene,selected_character_ids:options.selected_character_ids,has_user_reference:!!reference
    });
    const models=["openai/gpt-image-2.5-sunburst","openai/gpt-image-2.6-flare"];
    const attempts:Array<{model:string;error:string}>=[];
    let model=models[0],imageBytes:Uint8Array|null=null,contentType="image/png",cost:number|null=null;
    for (const candidate of models) {
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),240_000);
      try{
        const body:Record<string,unknown>={model:candidate,prompt,resolution:"1K",aspect_ratio:"3:4",n:1};
        if(reference)body.input_references=[{type:"image_url",image_url:{url:reference}}];
        const response=await fetch("https://openrouter.ai/api/v1/images",{
          method:"POST",headers:{Authorization:"Bearer "+apiKey,"Content-Type":"application/json","X-Title":"POYOZZ"},
          body:JSON.stringify(body),signal:controller.signal
        });
        const payload=asRow(await response.json().catch(()=>({})));
        if(!response.ok){const providerError=asRow(payload.error);throw new Error("image_provider_error:"+response.status+":"+asText(providerError.message||providerError.code,180));}
        const data=Array.isArray(payload.data)?asRow(payload.data[0]):{};
        if(typeof data.b64_json!=="string"||!data.b64_json)throw new Error("image_provider_returned_no_base64_data");
        imageBytes=decodeBase64(data.b64_json);contentType=asText(data.media_type,80)||"image/png";
        const reported=Number(asRow(payload.usage).cost);cost=Number.isFinite(reported)?reported:null;model=candidate;break;
      }catch(error){attempts.push({model:candidate,error:(error instanceof Error?error.message:"unknown_provider_error").slice(0,240)});}
      finally{clearTimeout(timeout);}
    }
    if(!imageBytes)throw new Error("image_models_exhausted:"+JSON.stringify(attempts));
    if(!imageBytes.byteLength||imageBytes.byteLength>10*1024*1024)throw new Error("image_size_out_of_range");
    const extension=imageExtension(contentType),photoId=crypto.randomUUID();
    storedPath=userId+"/"+chatType+"/"+chatId+"/"+photoId+"."+extension;
    await putR2Object(storedPath,imageBytes,contentType);
    const {data:photo,error:insertError}=await admin.from("chat_memory_photos").insert({
      id:photoId,owner_id:userId,chat_type:chatType,storage_path:storedPath,caption:"回憶快照",
      generation_model:model,generation_cost_usd:cost,session_id:chatType==="single"?chatId:null,group_id:chatType==="group"?chatId:null
    }).select("id,owner_id,chat_type,session_id,group_id,storage_path,caption,created_at,expires_at,status").single();
    if(insertError||!photo)throw new Error("memory_photo_record_create_failed");
    const {error:finishError}=await admin.rpc("finish_memory_photo_generation",{p_user_id:userId,p_request_id:requestId,p_photo_id:photo.id});
    if(finishError){await admin.from("chat_memory_photos").delete().eq("id",photo.id).eq("owner_id",userId);throw new Error("memory_photo_charge_settlement_failed");}
    return {photo,model,cost_usd:cost,image_bytes:imageBytes.byteLength,diamonds_charged:20};
  } catch(error) {
    if(storedPath)await deleteR2Object(storedPath).catch(()=>undefined);
    await admin.rpc("refund_memory_photo_generation",{p_user_id:userId,p_request_id:requestId}).catch(()=>undefined);
    throw error;
  }
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const { admin, user } = await authenticate(req);
    const body = asRow(await req.json().catch(() => ({})));
    const action = asText(body.action, 40);
    if (action === "sign") {
      const paths = Array.isArray(body.storage_paths) ? body.storage_paths.filter((value) => typeof value === "string") as string[] : [];
      if (paths.length > 20) return json({ error: "too_many_paths" }, 400);
      return json({ urls: await signPhotoUrls(admin, user.id, paths) });
    }
    if (action === "start") {
      return json(await startMemoryPhotoGeneration(admin,user.id,body),202);
    }
    if (action === "status") {
      return json(await getMemoryPhotoGenerationStatus(admin,user.id,body.request_id));
    }
    if (action === "generate") {
      const chatType = asText(body.chat_type, 12);
      const chatId = body.chat_id;
      if (!isUuid(chatId) || !["single", "group"].includes(chatType)) return json({ error: "invalid_chat_scope" }, 400);
      const result = await generateMemoryPhoto(admin, user.id, chatType, chatId, { request_id: body.request_id, custom_scene: body.custom_scene, selected_character_ids: body.selected_character_ids, user_reference: body.user_reference });
      return json(result, 201);
    }
    if (action === "delete") {
      const photoId = body.photo_id;
      if (!isUuid(photoId)) return json({ error: "invalid_photo_id" }, 400);
      const { data: photo, error: photoError } = await admin.from("chat_memory_photos")
        .select("id,owner_id,storage_path,status,deletion_attempts,generation_model").eq("id", photoId).eq("owner_id", user.id).maybeSingle();
      if (photoError || !photo || !["deleting", "delete_failed"].includes(photo.status)) {
        return json({ error: "photo_not_ready_for_deletion" }, 404);
      }
      if (!photo.generation_model) {
        return json({ error: "legacy_photo_not_supported" }, 409);
      }
      try {
        await deleteR2Object(photo.storage_path);
      } catch {
        await admin.from("chat_memory_photos").update({
          status: "delete_failed",
          deletion_attempts: Number(photo.deletion_attempts || 0) + 1,
          last_deletion_error: "r2_delete_failed",
        }).eq("id", photo.id).eq("owner_id", user.id);
        return json({ error: "photo_file_delete_failed" }, 503);
      }
      const { error: deleteError } = await admin.from("chat_memory_photos")
        .delete().eq("id", photo.id).eq("owner_id", user.id);
      if (deleteError) {
        await admin.from("chat_memory_photos").update({
          status: "delete_failed",
          last_deletion_error: "metadata_delete_failed",
        }).eq("id", photo.id).eq("owner_id", user.id);
        return json({ error: "photo_metadata_delete_failed" }, 503);
      }
      return json({ deleted: true, photo_id: photo.id });
    }
    return json({ error: "unsupported_action" }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown_error";
    const status = message === "unauthorized" ? 401 :
      message === "account_deletion_pending" ? 403 :
      message.includes("insufficient") ? 402 :
      message.includes("in_progress") ? 409 :
      message.startsWith("image_provider_error:") || message.startsWith("image_models_exhausted:") ? 502 :
      message.includes("wallet_charge_failed") ? 503 :
      message.includes("not_found") ? 404 :
      message.includes("missing") ? 503 : 400;
    return json({ error: message.slice(0, 240) }, status);
  }
});
