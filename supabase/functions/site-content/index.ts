import { createClient } from "npm:@supabase/supabase-js@2.57.4";
const corsHeaders={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:corsHeaders});
Deno.serve(async(request:Request)=>{
 if(request.method==="OPTIONS")return new Response("ok",{headers:corsHeaders});
 if(request.method!=="POST")return json({error:"method_not_allowed"},405);
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return json({error:"server_not_configured"},503);
 try{
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const now=new Date().toISOString();
  const {data,error}=await admin.schema("admin_private").from("site_content_items")
   .select("id,item_type,title,body,image_url,cta_text,cta_url,display_order")
   .eq("item_type","explore_banner").eq("status","published").eq("target_type","all")
   .or("starts_at.is.null,starts_at.lte."+now)
   .or("ends_at.is.null,ends_at.gte."+now)
   .order("display_order",{ascending:true}).order("created_at",{ascending:false}).limit(10);
  if(error)throw error;
  return json({banners:data??[]});
 }catch{return json({error:"site_content_unavailable"},503)}
});
