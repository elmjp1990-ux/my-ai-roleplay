import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { requestOpenRouterChatCompletion, POYOZZ_DEFAULT_CHAT_MODEL } from "../_shared/openrouter-chat-completions.ts";
import { recordAiGenerationCost } from "../_shared/ai-generation-cost-ledger.ts";
import { recordAiGenerationRaw } from "../_shared/ai-generation-raw-records.ts";
import { putR2Object, signR2ReadUrl, deleteR2Object } from "../_shared/r2-memory-storage.ts";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
const text=(v:unknown,max=3000)=>typeof v==="string"?v.trim().slice(0,max):"";
const characterTextLength=(value:unknown)=>{
 const valueText=String(value??"");
 return typeof Intl!=="undefined"&&Intl.Segmenter
  ? [...new Intl.Segmenter("zh-Hant",{granularity:"grapheme"}).segment(valueText)].length
  : Array.from(valueText).length;
};
const row=(v:unknown)=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
const uuid=()=>crypto.randomUUID();

Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),apiKey=Deno.env.get("OPENROUTER_API_KEY");
 if(!url||!anon||!service||!apiKey)return json({error:"ai_character_creation_service_unavailable"},503);
 const auth=req.headers.get("Authorization")||"";
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:userData,error:userError}=await userClient.auth.getUser();
 const user=userData?.user;if(userError||!user)return json({error:"authentication_required"},401);
 const admin=createClient(url,service);
 let input:Record<string,unknown>;try{input=row(await req.json());}catch{return json({error:"invalid_json"},400);}
 const name=text(input.name,25),outline=text(input.outline,3000),tags=Array.isArray(input.tags)?input.tags.filter(v=>typeof v==="string").slice(0,5).map(v=>text(v,40)):[];
 const wantImages=input.generate_images===true,imageCount=wantImages?Math.max(1,Math.min(4,Number(input.image_count)||1)):0;
 if(!name||!outline)return json({error:"name_and_outline_required"},400);
 const requestId=uuid();let charged=false;
 const refund=async(imagesOnly=false)=>{try{await admin.rpc("refund_ai_character_creation",{p_user_id:user.id,p_request_id:requestId,p_refund_images:imagesOnly});}catch{}};
 try{
  const {data:charge,error:chargeError}=await admin.rpc("begin_ai_character_creation",{p_user_id:user.id,p_request_id:requestId,p_image_count:imageCount});
  if(chargeError)throw new Error(chargeError.message.includes("insufficient")?"鑽石不足，請先補充鑽石。":"角色創作扣款未成功："+chargeError.message);
  charged=true;
  const system=`你是 POYOZZ 的角色創作編輯。請依照下列角色資料欄位一次生成完整、可直接編輯的角色草稿。只輸出 JSON，不要 Markdown。角色名需保留輸入名稱。生成內容必須彼此一致且適合長期互動扮演；不要把玩家寫成角色，不要代替玩家做決定或說話。故事大綱是創作依據，不可忽略。公開介紹 2000 字內，開場白 1000 字內，角色人格設定 15000 字內，人格愛好喜歡與不喜歡各 500 字內，日程 500 字內，私密設定 10000 字內。角色手機欄位名稱與內容生成指示不設字數上限。手機通知最多 8 則，每則有 display 和 instruction。日常行程以自由描述為主。若大綱沒提供的細節，可合理補足但不要矛盾。JSON keys: name, gender(male/female/ambiguous), age, race, worldview_tags(array), intro, opening, personality_profile(object with coreTraits,values,speechStyle,behaviorRules,likes,dislikes,boundaries,relationshipPacing,occupation), encounter_schedule_description, private_info, style, phone_settings(object with noticePrompts array of {display,instruction}).`;
  const generationId=uuid(),generationStartedAt=Date.now();
  const characterRequestPrompt=`SYSTEM:\\n${system}\\nUSER:\\n角色名稱：${name}\\n故事大綱：\\n${outline}\\n作者標籤：${tags.join("、")}`;
  let result: Awaited<ReturnType<typeof requestOpenRouterChatCompletion>>;
  try {
   result=await requestOpenRouterChatCompletion({apiKey,model:POYOZZ_DEFAULT_CHAT_MODEL,temperature:0.75,timeoutMs:80000,messages:[{role:"system",content:system},{role:"user",content:`角色名稱：${name}\\n故事大綱：\\n${outline}\\n作者標籤：${tags.join("、")}`}],responseFormat:{type:"json_object"},disableProviderFallback:true});
  }catch(error){
   const errorCode=error instanceof Error&&error.name==="AbortError"?"provider_timeout":"provider_request_exception";
   await Promise.all([
    recordAiGenerationCost(admin,{generationId,featureType:"character_creation_text",userId:user.id,provider:"openrouter",model:POYOZZ_DEFAULT_CHAT_MODEL,status:errorCode==="provider_timeout"?"timeout":"failed",billingStatus:"pending",durationMs:Date.now()-generationStartedAt,errorCode,metadata:{response_format:"json_object",request_started:true}}),
    recordAiGenerationRaw(admin,{generationId,featureType:"character_creation_text",userId:user.id,provider:"openrouter",model:POYOZZ_DEFAULT_CHAT_MODEL,requestPrompt:characterRequestPrompt,status:errorCode==="provider_timeout"?"timeout":"failed",errorCode})
   ]);
   throw error;
  }
  const usage=row(result.usage);
  await Promise.all([
   recordAiGenerationCost(admin,{generationId,featureType:"character_creation_text",userId:user.id,provider:result.provider,model:result.model,providerRequestId:result.requestId,inputTokens:Number(usage.prompt_tokens)||null,outputTokens:Number(usage.completion_tokens)||null,totalTokens:Number(usage.total_tokens)||null,costUsd:usage.cost==null?null:Number(usage.cost),status:result.result.kind==="generated"?"success":"failed",billingStatus:usage.cost==null?"pending":"confirmed",durationMs:result.durationMs||Date.now()-generationStartedAt,errorCode:result.result.kind==="provider_error"?result.result.code:null,metadata:{response_format:"json_object"}}),
   recordAiGenerationRaw(admin,{generationId,featureType:"character_creation_text",userId:user.id,provider:result.provider,model:result.model,providerRequestId:result.requestId,requestPrompt:characterRequestPrompt,rawOutputText:result.rawOutputText,rawResponseBody:result.rawResponseBody,status:result.result.kind==="generated"?"success":"failed",errorCode:result.result.kind==="provider_error"?result.result.code:null})
  ]);
  if(result.result.kind!=="generated"||!result.result.text)throw new Error("AI 角色文字生成失敗："+(result.result.kind==="provider_error"?result.result.code:result.result.kind));
  let character:Record<string,unknown>;try{character=row(JSON.parse(result.result.text));}catch{throw new Error("AI 回傳格式不是有效 JSON。");}
  if(!text(character.name,25)||!text(character.intro,2000)||!text(character.opening,1000))throw new Error("AI 生成資料缺少角色名稱、公開介紹或開場白，或開場白超過 1000 字。");
  if(characterTextLength(character.intro)>2000||characterTextLength(character.opening)>1000||characterTextLength(row(character.personality_profile).coreTraits)>15000||characterTextLength(row(character.personality_profile).likes)>500||characterTextLength(row(character.personality_profile).dislikes)>500||characterTextLength(character.encounter_schedule_description)>500||characterTextLength(character.private_info)>10000)throw new Error("AI 生成的角色資料有欄位超過設定字數上限，請重新生成。");
  character.name=name;
  const characterId=uuid();
  let images:Array<{path:string,url:string}>=[];
  let uploadedImagePaths:string[]=[];
  let imageProviderCost:number|null=null,imageProviderRequestId:string|null=null,imageGenerationStartedAt=0,imagePromptForArchive="",imageRawRecordWritten=false;
  if(imageCount>0){
   const imageGenerationId=uuid();imageGenerationStartedAt=Date.now();
   try{
    const imagePrompt='Create '+imageCount+' separate premium POYOZZ character portrait illustrations. Match POYOZZ existing scene-art direction: refined Korean-style semi-realistic anime illustration with luxurious detailed painterly rendering, polished thick-paint brushwork and layered soft shading, dimensional facial features and expressive eyes, beautifully rendered hair and fabric textures, cinematic soft lighting, subtle atmospheric depth, elegant romantic mood, rich harmonious colors. The portrait belongs to the same visual world as POYOZZ scene illustrations. Character name: '+name+'. Background and personality: '+text(character.intro,700)+'. Appearance and outfit: '+text(row(character.personality_profile).appearance,500)+'. Maintain identity and story details. Vertical 3:4 composition, refined upper-body portrait, clean softly atmospheric background. Adult character only. Avoid flat cel-shading, chibi, simplistic anime, cartoon, western comic, photorealistic photography, rough sketch, low detail, text, watermark, collage.';
    imagePromptForArchive=imagePrompt;
    const imageResponse=await fetch('https://openrouter.ai/api/v1/images',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','X-Title':'POYOZZ'},body:JSON.stringify({model:'openai/gpt-image-2.6-flare',prompt:imagePrompt,n:imageCount,aspect_ratio:'3:4',output_format:'png'}),signal:AbortSignal.timeout(120000)});
    const imagePayload=row(await imageResponse.json());
    imageProviderCost=Number(row(imagePayload.usage).cost??imagePayload.cost);
    if(!Number.isFinite(imageProviderCost)||imageProviderCost<0)imageProviderCost=null;
    imageProviderRequestId=text(imagePayload.id,160)||null;
    const imageArchivePayload={...imagePayload,data:Array.isArray(imagePayload.data)?imagePayload.data.map(item=>{const rowData=row(item);const {b64_json,...safeFields}=rowData;return safeFields;}):imagePayload.data};
    await recordAiGenerationRaw(admin,{generationId:imageGenerationId,featureType:"character_creation_image",userId:user.id,provider:"openrouter",model:"openai/gpt-image-2.6-flare",providerRequestId:imageProviderRequestId,requestPrompt:imagePromptForArchive,rawResponseBody:JSON.stringify(imageArchivePayload),status:imageResponse.ok?"success":"failed",errorCode:imageResponse.ok?null:"image_provider_http_"+imageResponse.status});
    imageRawRecordWritten=true;
    if(!imageResponse.ok)throw new Error('image_provider_http_'+imageResponse.status);
    const imageRows=Array.isArray(imagePayload.data)?imagePayload.data:[];
    const encoded=imageRows.map(v=>typeof row(v).b64_json==='string'?row(v).b64_json:'').filter(Boolean).slice(0,imageCount);
    if(encoded.length!==imageCount)throw new Error('image_output_incomplete');
    for(const b64 of encoded){
      const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
      const path='ai-character-illustrations/'+user.id+'/'+characterId+'/'+uuid()+'.png';
      await putR2Object(path,bytes,'image/png');
      uploadedImagePaths.push(path);
      const signedUrl=await signR2ReadUrl(path,604800);
      if(!signedUrl)throw new Error('generated_image_signed_url_failed');
      images.push({path,url:signedUrl});
    }
   }catch(error){
    if(!imageRawRecordWritten){
     const errorCode=error instanceof Error&&(error.name==="TimeoutError"||error.name==="AbortError")?"provider_timeout":"image_provider_request_or_processing_failed";
     await recordAiGenerationRaw(admin,{generationId:imageGenerationId,featureType:"character_creation_image",userId:user.id,provider:"openrouter",model:"openai/gpt-image-2.6-flare",requestPrompt:imagePromptForArchive||null,status:errorCode==="provider_timeout"?"timeout":"failed",errorCode});
     imageRawRecordWritten=true;
    }
    if(uploadedImagePaths.length)await Promise.allSettled(uploadedImagePaths.map(path=>deleteR2Object(path)));
    await refund(true);images=[];console.warn('ai_character_image_generation_failed',String(error));
   }
   await recordAiGenerationCost(admin,{generationId:imageGenerationId,featureType:"character_creation_image",userId:user.id,provider:"openrouter",model:"openai/gpt-image-2.6-flare",providerRequestId:imageProviderRequestId,costUsd:imageProviderCost,status:images.length===imageCount?"success":"failed",billingStatus:imageProviderCost===null?"pending":"confirmed",durationMs:Date.now()-imageGenerationStartedAt,errorCode:images.length===imageCount?null:"image_generation_or_storage_failed",metadata:{requested_images:imageCount,completed_images:images.length}});
  }
  const {error:completeError}=await admin.rpc("complete_ai_character_creation",{p_user_id:user.id,p_request_id:requestId});
  if(completeError)throw new Error("AI 已完成但扣款結算驗證失敗，請聯絡客服："+completeError.message);
  return json({character,character_id:characterId,images,cost:30+(images.length===imageCount?imageCount*4:0),image_generation_failed:imageCount>0&&images.length===0});
 }catch(error){if(charged)await refund(false);return json({error:text(error instanceof Error?error.message:"ai_character_creation_failed",500)},500);}
});
