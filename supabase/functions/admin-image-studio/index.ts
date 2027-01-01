import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { putR2Object, signR2ReadUrl } from "../_shared/r2-memory-storage.ts";
import { recordAiGenerationCost } from "../_shared/ai-generation-cost-ledger.ts";
import { recordAiGenerationRaw } from "../_shared/ai-generation-raw-records.ts";

const cors={ "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods":"POST, OPTIONS", "Content-Type":"application/json" };
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
const models=["openai/gpt-image-2.5-sunburst","openai/gpt-image-2.6-flare"];
const row=(v:unknown):Record<string,any>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,any>:{};
const text=(v:unknown,max=12000)=>typeof v==="string"?v.trim().slice(0,max):"";
function decode(value:string){const raw=atob(value);const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return bytes;}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),anon=req.headers.get("apikey"),token=req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
 if(!url||!service||!anon||!token)return json({error:"unauthorized"},401);
 const userClient=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data:auth,error:authError}=await userClient.auth.getUser(token);
 if(authError||!auth.user)return json({error:"unauthorized"},401);
 const {data:allowed,error:permissionError}=await userClient.rpc("admin_has_my_permission",{p_permission_key:"assets.read"});
 if(permissionError||allowed!==true)return json({error:"admin_forbidden"},403);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 let body:Record<string,any>={};try{body=row(await req.json())}catch{return json({error:"invalid_json"},400)}
 const action=text(body.action,40);
 if(!["list","save_template","generate"].includes(action))return json({error:"invalid_action"},400);
 if(action!=="list"){
  const {data:canManage,error:manageError}=await userClient.rpc("admin_has_my_permission",{p_permission_key:"assets.manage"});
  if(manageError||canManage!==true)return json({error:"admin_forbidden"},403);
 }
 try{
  if(action==="list"){
   const [templates,history]=await Promise.all([
    admin.schema("admin_private").from("image_studio_prompt_templates").select("template_key,display_name,prompt_text,is_enabled,updated_at").order("display_name"),
    admin.schema("admin_private").from("image_studio_generations").select("id,purpose,prompt_text,model,aspect_ratio,width,height,cost_usd,billing_status,duration_ms,status,error_code,created_at,storage_path").order("created_at",{ascending:false}).limit(100)
   ]);
   if(templates.error||history.error)throw new Error("image_studio_query_failed");
   const rows=[];for(const item of history.data||[]){let image_url=null;if(item.status==="success"){try{image_url=await signR2ReadUrl(item.storage_path,300)}catch{}}const {storage_path,...safe}=item;rows.push({...safe,image_url})}
   return json({templates:templates.data||[],history:rows,models,provider:"OpenRouter"});
  }
  if(action==="save_template"){
   const key=text(body.template_key,60),prompt=text(body.prompt_text,10000);
   if(!/^[a-z0-9_]{2,60}$/.test(key)||!prompt)return json({error:"invalid_template"},400);
   const {error}=await admin.schema("admin_private").from("image_studio_prompt_templates").update({prompt_text:prompt,updated_by:auth.user.id,updated_at:new Date().toISOString()}).eq("template_key",key);
   if(error)throw new Error("template_save_failed");
   return json({saved:true});
  }
  if(action!=="generate")return json({error:"invalid_action"},400);
  const purpose=text(body.purpose,40),prompt=text(body.prompt_text,12000),requestedRatio=text(body.aspect_ratio,20);
  const allowedPurposes=["encounter_scene","character_intro","event_banner","character_portrait","custom"];
  const allowedRatios=["1:1","3:4","4:3","9:16","16:9","2:3","3:2"];
  const width=Number(body.width)||null,height=Number(body.height)||null;
  const customSize = requestedRatio==="custom" || !allowedRatios.includes(requestedRatio);
  const validCustomSize = Boolean(width&&height&&Number.isInteger(width)&&Number.isInteger(height)&&width>=256&&height>=256&&width<=4096&&height<=4096&&width%16===0&&height%16===0&&Math.max(width,height)/Math.min(width,height)<=3&&(width*height)<=16_777_216);
  const ratio=customSize&&validCustomSize?width+":"+height:requestedRatio;
  if(!allowedPurposes.includes(purpose)||!prompt||(customSize&&!validCustomSize))return json({error:"invalid_generation_options",hint:"自訂寬高需為 256–4096、16 的倍數、長短邊比例不超過 3:1，總像素不超過 16.7MP。"},400);

  const apiKey=Deno.env.get("OPENROUTER_API_KEY");if(!apiKey)return json({error:"image_provider_unavailable"},503);
  const generationId=crypto.randomUUID(),started=Date.now();let chosen="",payload:Record<string,any>={},response:Response|null=null,lastError="";
  for(const model of models){
   try{
    response=await fetch("https://openrouter.ai/api/v1/images",{method:"POST",headers:{Authorization:"Bearer "+apiKey,"Content-Type":"application/json","X-Title":"POYOZZ Admin Image Studio"},body:JSON.stringify({model,prompt,...(customSize?{size:`${width}x${height}`}:{aspect_ratio:ratio}),quality:"high",n:1,response_format:"b64_json"}),signal:AbortSignal.timeout(135000)});
    payload=row(await response.json().catch(()=>({})));chosen=model;
    if(response.ok&&Array.isArray(payload.data)&&typeof row(payload.data[0]).b64_json==="string")break;
    lastError="image_provider_http_"+response.status;
   }catch(e){lastError=e instanceof Error?e.message:"image_provider_transport_error"}
  }
  const data=Array.isArray(payload.data)?row(payload.data[0]):{},usage=row(payload.usage),ok=Boolean(response?.ok&&typeof data.b64_json==="string");
  const cost=usage.cost!==null&&usage.cost!==undefined&&usage.cost!==""&&Number.isFinite(Number(usage.cost))?Number(usage.cost):null;
  await Promise.all([
   recordAiGenerationCost(admin,{generationId,featureType:"admin_image_studio",userId:auth.user.id,provider:"openrouter",model:chosen||models[0],providerRequestId:response?.headers.get("x-generation-id")||text(payload.id,160)||generationId,costUsd:cost,status:ok?"success":"failed",billingStatus:cost===null?"pending":"confirmed",durationMs:Date.now()-started,errorCode:ok?null:lastError,metadata:{purpose,aspect_ratio:ratio,width,height}}),
   recordAiGenerationRaw(admin,{generationId,featureType:"admin_image_studio",userId:auth.user.id,provider:"openrouter",model:chosen||models[0],providerRequestId:response?.headers.get("x-generation-id")||text(payload.id,160)||generationId,requestPrompt:prompt,rawResponseBody:JSON.stringify({...payload,data:Array.isArray(payload.data)?payload.data.map((x:any)=>{const {b64_json,...safe}=row(x);return safe}):payload.data}),status:ok?"success":"failed",errorCode:ok?null:lastError})
  ]);
  if(!ok){await admin.schema("admin_private").from("image_studio_generations").insert({created_by:auth.user.id,purpose,prompt_text:prompt,model:chosen||models[0],aspect_ratio:ratio,width,height,storage_path:"failed/"+generationId,status:"failed",cost_usd:cost,billing_status:cost===null?"pending":"confirmed",duration_ms:Date.now()-started,provider_request_id:response?.headers.get("x-generation-id"),error_code:lastError});return json({error:"image_generation_failed",detail:lastError,model:chosen||models[0],cost_usd:cost},502)}
  const bytes=decode(data.b64_json);if(!bytes.length||bytes.length>15*1024*1024)return json({error:"image_output_size_invalid"},502);
  const mime=text(data.media_type,40)||"image/png",ext=mime==="image/jpeg"?"jpg":mime==="image/webp"?"webp":"png",path="admin/image-studio/"+generationId+"."+ext;
  await putR2Object(path,bytes,mime);
  const {error:insertError}=await admin.schema("admin_private").from("image_studio_generations").insert({id:generationId,created_by:auth.user.id,purpose,prompt_text:prompt,model:chosen,aspect_ratio:ratio,width,height,storage_path:path,cost_usd:cost,billing_status:cost===null?"pending":"confirmed",duration_ms:Date.now()-started,status:"success",provider_request_id:response?.headers.get("x-generation-id")});
  if(insertError)throw new Error("image_history_write_failed");
  return json({success:true,id:generationId,model:chosen,cost_usd:cost,billing_status:cost===null?"pending":"confirmed",duration_ms:Date.now()-started,image_url:await signR2ReadUrl(path,900)});
 }catch(error){console.error("admin image studio failed",String(error));return json({error:"image_studio_unavailable"},503)}
});