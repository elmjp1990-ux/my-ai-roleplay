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
  const token=authorization.match(/^Bearer\s+(.+)$/i)?.[1]||"";
  let userId:string|null=null;
  if(token){
   const {data,error}=await admin.auth.getUser(token);
   if(!error&&data.user)userId=data.user.id;
  }
  const action=String(body.action||"list");
  if(action==="mark_read"||action==="mark_all_read"){
   if(!userId)return json({error:"authentication_required"},401);
   const {data,error}=await admin.rpc("site_content_mark_read",{p_user_id:userId,p_content_id:action==="mark_read"?String(body.content_id||""):null});
   if(error)throw error;
   return json({success:true,marked:data??0});
  }
  const {data,error}=await admin.rpc("site_content_feed",{p_user_id:userId});
  if(error)throw error;
  return json(data??{banners:[],announcements:[],authenticated:!!userId});
 }catch(error){
  console.error("site-content failed",error);
  return json({error:"site_content_unavailable"},503);
 }
});
