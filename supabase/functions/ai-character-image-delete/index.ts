import { createClient } from "npm:@supabase/supabase-js@2";
import { deleteR2Object } from "../_shared/r2-memory-storage.ts";

const corsHeaders={
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods":"POST, OPTIONS",
  "Content-Type":"application/json",
};

Deno.serve(async request=>{
  if(request.method==="OPTIONS")return new Response("ok",{headers:corsHeaders});
  if(request.method!=="POST")return new Response(JSON.stringify({error:"method_not_allowed"}),{status:405,headers:corsHeaders});
  try{
    const authorization=request.headers.get("Authorization")||"";
    const token=authorization.replace(/^Bearer\s+/i,"").trim();
    if(!token) return new Response(JSON.stringify({error:"unauthorized"}),{status:401,headers:corsHeaders});
    const supabaseUrl=Deno.env.get("SUPABASE_URL")||"";
    const anonKey=Deno.env.get("SUPABASE_ANON_KEY")||"";
    const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
    if(!supabaseUrl||!anonKey||!serviceKey)throw new Error("supabase_configuration_missing");
    const caller=createClient(supabaseUrl,anonKey,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error}=await caller.auth.getUser(token);
    if(error||!user?.id)return new Response(JSON.stringify({error:"unauthorized"}),{status:401,headers:corsHeaders});
    const body=await request.json().catch(()=>({}));
    const characterId=String(body?.character_id||"");
    const path=String(body?.image_path||"");
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const safeCharacterId=uuid.test(characterId);
    const expectedPrefix="ai-character-illustrations/"+user.id+"/"+characterId+"/";
    const validPath=safeCharacterId&&path.startsWith(expectedPrefix)&&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$/i.test(path.slice(expectedPrefix.length));
    if(!validPath)return new Response(JSON.stringify({error:"invalid_image_path"}),{status:400,headers:corsHeaders});
    const admin=createClient(supabaseUrl,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:character,error:characterError}=await admin.from("characters").select("id,author_id").eq("id",characterId).eq("author_id",user.id).is("deleted_at",null).maybeSingle();
    if(characterError||!character)return new Response(JSON.stringify({error:"character_not_owned"}),{status:403,headers:corsHeaders});
    await deleteR2Object(path);
    return new Response(JSON.stringify({deleted:true}),{status:200,headers:corsHeaders});
  }catch(error){
    console.error("AI character image deletion failed",error);
    return new Response(JSON.stringify({error:error instanceof Error?error.message:"image_delete_failed"}),{status:500,headers:corsHeaders});
  }
});
