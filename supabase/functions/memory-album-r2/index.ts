import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { deleteR2Object, getR2Object, putR2Object, signR2ReadUrl } from "../_shared/r2-memory-storage.ts";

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

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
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

async function startMemoryPhotoGeneration(admin: any, userId: string, body: Record<string, unknown>) {
  const requestId=body.request_id;
  if(!isUuid(requestId))throw new Error("invalid_generation_request_id");
  const chatType=asText(body.chat_type,12),chatId=body.chat_id;
  if(!isUuid(chatId)||!["single","group"].includes(chatType))throw new Error("invalid_chat_scope");
  const selected=Array.isArray(body.selected_character_ids)?body.selected_character_ids.filter(isUuid).slice(0,4) as string[]:[];
  if(!selected.length)throw new Error("selected_character_required");
  const customScene=asText(body.custom_scene,1200);
  const reference=asText(body.user_reference,1024*1024);
  let referencePath:string|null=null;
  if(reference){
    let bytes:Uint8Array|undefined,contentType="";
    const dataMatch=reference.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i);
    if(dataMatch){contentType=dataMatch[1].toLowerCase();bytes=decodeBase64(dataMatch[2]);}
    else if(/^https:\/\//i.test(reference)){
      // Keep remote account-avatar URLs as URLs; do not make the Edge Function fetch arbitrary hosts.
      referencePath=reference;
    }else throw new Error("invalid_user_reference");
    if(bytes){
      if(!bytes.byteLength||bytes.byteLength>750*1024)throw new Error("user_reference_too_large");
      const ext=contentType==="image/png"?"png":contentType==="image/webp"?"webp":"jpg";
      referencePath=userId+"/tmp/"+requestId+"."+ext;
      await putR2Object(referencePath,bytes,contentType);
    }
  }
  const {data:queued,error}=await admin.rpc("enqueue_memory_photo_generation",{
    p_user_id:userId,p_request_id:requestId,p_chat_type:chatType,p_chat_id:chatId,
    p_selected_character_ids:selected,p_custom_scene:customScene,p_user_reference_path:referencePath
  });
  if(error){
    if(referencePath&&referencePath.startsWith(userId+"/tmp/")&&error.code)await deleteR2Object(referencePath).catch(()=>undefined);
    throw new Error("generation_enqueue_failed:"+asText(error.message,160));
  }
  if(!["queued","processing"].includes(String(queued?.status||""))){
    if(referencePath&&referencePath.startsWith(userId+"/tmp/"))await deleteR2Object(referencePath).catch(()=>undefined);
  }
  return {request_id:requestId,status:queued?.status||"queued",replayed:!!queued?.replayed,cost:20,payment_method:queued?.payment_method||"diamonds"};
}

async function getMemoryPhotoGenerationStatus(admin:any,userId:string,requestId:unknown){
  if(!isUuid(requestId))throw new Error("invalid_generation_request_id");
  const {data:job,error}=await admin.rpc("get_memory_photo_generation_job",{p_user_id:userId,p_request_id:requestId});
  if(error)throw new Error("generation_status_unavailable");
  if(!job)throw new Error("generation_job_not_found");
  const {data:charge}=await admin.from("memory_photo_generation_charges")
    .select("payment_method,status,cost").eq("owner_id",userId).eq("request_id",requestId).maybeSingle();
  const statusWithPayment={...job,payment_method:charge?.payment_method||null,charge_status:charge?.status||null,charge_cost:charge?.cost||null};
  if(statusWithPayment.status==="succeeded"&&statusWithPayment.photo_id){
    const {data:photo,error:photoError}=await admin.from("chat_memory_photos")
      .select("id,owner_id,chat_type,session_id,group_id,storage_path,caption,created_at,expires_at,status")
      .eq("id",job.photo_id).eq("owner_id",userId).maybeSingle();
    if(photoError||!photo)throw new Error("generated_photo_unavailable");
    const urls=await signPhotoUrls(admin,userId,[photo.storage_path]);
    return { ...statusWithPayment, photo:{...photo,image_url:urls[photo.storage_path]||null} };
  }
  return statusWithPayment;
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
    if (action === "list_failed") {
      const chatType=asText(body.chat_type,12),chatId=body.chat_id;
      if(!isUuid(chatId)||!["single","group"].includes(chatType))return json({error:"invalid_chat_scope"},400);
      const parent=chatType==="single"
        ? await admin.from("chat_sessions").select("id").eq("id",chatId).eq("user_id",user.id).is("deleted_at",null).maybeSingle()
        : await admin.from("chat_groups").select("id").eq("id",chatId).eq("owner_id",user.id).is("archived_at",null).is("deleted_at",null).maybeSingle();
      if(parent.error||!parent.data)return json({error:"chat_not_available"},404);
      const {data:jobs,error:jobsError}=await admin.from("memory_photo_generation_jobs")
        .select("request_id,chat_type,chat_id,status,error_code,created_at,completed_at")
        .eq("owner_id",user.id).eq("chat_type",chatType).eq("chat_id",chatId).eq("status","failed")
        .order("created_at",{ascending:false}).limit(30);
      if(jobsError)throw new Error("generation_history_unavailable");
      const ids=(jobs||[]).map((job:any)=>job.request_id);
      const {data:charges,error:chargesError}=ids.length?await admin.from("memory_photo_generation_charges")
        .select("request_id,payment_method,status,cost").eq("owner_id",user.id).in("request_id",ids):{data:[],error:null};
      if(chargesError)throw new Error("generation_history_unavailable");
      const chargeById=new Map((charges||[]).map((charge:any)=>[charge.request_id,charge]));
      return json({jobs:(jobs||[]).map((job:any)=>({...job,payment_method:chargeById.get(job.request_id)?.payment_method||null,charge_status:chargeById.get(job.request_id)?.status||null,cost:chargeById.get(job.request_id)?.cost||null}))});
    }
    if (action === "delete_failed") {
      const requestId=body.request_id;
      if(!isUuid(requestId))return json({error:"invalid_generation_request_id"},400);
      const {data:job,error:jobError}=await admin.from("memory_photo_generation_jobs")
        .select("request_id,status,photo_id").eq("request_id",requestId).eq("owner_id",user.id).maybeSingle();
      if(jobError||!job||job.status!=="failed"||job.photo_id)return json({error:"failed_job_not_available"},404);
      const {data:charge,error:chargeError}=await admin.from("memory_photo_generation_charges")
        .select("status").eq("request_id",requestId).eq("owner_id",user.id).maybeSingle();
      if(chargeError)throw new Error("generation_history_unavailable");
      if(!charge||charge.status!=="refunded")return json({error:"generation_refund_not_confirmed"},409);
      const {error:deleteError}=await admin.from("memory_photo_generation_jobs").delete()
        .eq("request_id",requestId).eq("owner_id",user.id).eq("status","failed");
      if(deleteError)throw new Error("generation_history_delete_failed");
      return json({deleted:true,request_id:requestId});
    }
    if (action === "download") {
      const photoId = body.photo_id;
      if (!isUuid(photoId)) return json({ error: "invalid_photo_id" }, 400);
      const { data: photo, error: photoError } = await admin.from("chat_memory_photos")
        .select("id,owner_id,chat_type,session_id,group_id,storage_path,caption,status,deleted_at,expires_at,generation_model")
        .eq("id", photoId).eq("owner_id", user.id).maybeSingle();
      if (photoError || !photo || photo.status !== "active" || photo.deleted_at || new Date(photo.expires_at).getTime() <= Date.now() || !photo.generation_model) {
        return json({ error: "photo_not_available" }, 404);
      }
      const parentQuery = photo.chat_type === "single"
        ? admin.from("chat_sessions").select("id").eq("id", photo.session_id).eq("user_id", user.id).is("deleted_at", null).maybeSingle()
        : admin.from("chat_groups").select("id").eq("id", photo.group_id).eq("owner_id", user.id).is("archived_at", null).is("deleted_at", null).maybeSingle();
      const { data: parent, error: parentError } = await parentQuery;
      if (parentError || !parent) return json({ error: "photo_not_available" }, 404);
      try {
        const object = await getR2Object(photo.storage_path);
        const downloadBody = new ArrayBuffer(object.body.byteLength);
        new Uint8Array(downloadBody).set(object.body);
        const safeName = String(photo.caption || "POYOZZ-回憶相片").replace(/[\\r\\n"]/g, "_").slice(0, 80);
        return new Response(downloadBody, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": object.contentType,
            "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(safeName + ".webp"),
            "Cache-Control": "private, no-store",
          },
        });
      } catch {
        return json({ error: "photo_file_unavailable" }, 503);
      }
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
      message.includes("wallet_charge_failed") || message.includes("generation_enqueue_failed") ||
      message.includes("generation_status_unavailable") || message.includes("generated_photo_unavailable") ? 503 :
      message.includes("not_found") ? 404 :
      message.includes("missing") ? 503 : 400;
    return json({ error: message.slice(0, 240) }, status);
  }
});
