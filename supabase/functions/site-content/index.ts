import { createClient } from "npm:@supabase/supabase-js@2.57.4";
const corsHeaders={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:corsHeaders});
const active=(row:any,now:number)=>row.status==="published"&&(!row.starts_at||Date.parse(row.starts_at)<=now)&&(!row.ends_at||Date.parse(row.ends_at)>=now);
Deno.serve(async(request:Request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:corsHeaders});
 if(request.method!=="POST")return json({error:"method_not_allowed"},405);
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return json({error:"server_not_configured"},503);
 try{
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const body=await request.json().catch(()=>({})) as Record<string,unknown>;
  const authorization=request.headers.get("authorization")||"";
  const token=authorization.match(/^Bearer\\s+(.+)$/i)?.[1]||"";
  let userId:string|null=null;
  if(token){
   const {data,error}=await admin.auth.getUser(token);
   if(!error&&data.user)userId=data.user.id;
  }
  const action=String(body.action||"list");
  if(action==="mark_read"||action==="mark_all_read"){
   if(!userId)return json({error:"authentication_required"},401);
   const now=new Date().toISOString();
   const {data:rows,error}=await admin.schema("admin_private").from("site_content_items")
    .select("id,target_type,target_user_ids,starts_at,ends_at,status,item_type")
    .in("item_type",["system_announcement","activity"]).eq("status","published").limit(500);
   if(error)throw error;
   const eligible=(rows||[]).filter((row:any)=>active(row,Date.now())&&(row.target_type==="all"||(row.target_type==="selected"&&(row.target_user_ids||[]).includes(userId))));
   const ids=action==="mark_read"?eligible.filter((row:any)=>row.id===String(body.content_id||"")).map((row:any)=>row.id):eligible.map((row:any)=>row.id);
   if(action==="mark_read"&&!ids.length)return json({error:"content_not_available"},404);
   if(ids.length){
    const result=await admin.schema("admin_private").from("site_content_user_reads").upsert(ids.map((content_id:string)=>({content_id,user_id:userId,read_at:now})),{onConflict:"content_id,user_id"});
    if(result.error)throw result.error;
   }
   return json({success:true,marked:ids.length});
  }
  const now=new Date().toISOString();
  const {data:rows,error}=await admin.schema("admin_private").from("site_content_items")
   .select("id,item_type,title,body,image_url,cta_text,cta_url,display_order,target_type,target_user_ids,starts_at,ends_at,created_at")
   .eq("status","published").in("item_type",["explore_banner","system_announcement","activity"])
   .order("display_order",{ascending:true}).order("created_at",{ascending:false}).limit(500);
  if(error)throw error;
  const live=(rows||[]).filter((row:any)=>active(row,Date.now()));
  const banners=live.filter((row:any)=>row.item_type==="explore_banner"&&row.target_type==="all").slice(0,10);
  const announcements=userId?live.filter((row:any)=>["system_announcement","activity"].includes(row.item_type)&&(row.target_type==="all"||(row.target_type==="selected"&&(row.target_user_ids||[]).includes(userId)))):[];
  let readIds=new Set<string>();
  if(userId&&announcements.length){
   const {data:reads,error:readError}=await admin.schema("admin_private").from("site_content_user_reads").select("content_id").eq("user_id",userId).in("content_id",announcements.map((row:any)=>row.id));
   if(readError)throw readError;
   readIds=new Set((reads||[]).map((row:any)=>row.content_id));
  }
  return json({banners,announcements:announcements.map((row:any)=>({id:row.id,title:row.title,body:row.body,at:row.created_at,read:readIds.has(row.id),itemType:row.item_type,cta_text:row.cta_text,cta_url:row.cta_url})),authenticated:!!userId});
 }catch(error){
  console.error("site-content failed",error);
  return json({error:"site_content_unavailable"},503);
 }
});
