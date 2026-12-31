import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

function getPublishableKey(): string | null {
  const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (raw) {
    try {
      const keys = JSON.parse(raw) as Record<string, string>;
      if (typeof keys.default === "string" && keys.default.startsWith("sb_publishable_")) {
        return keys.default;
      }
    } catch {
      return null;
    }
  }
  const fallback = Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  return fallback?.startsWith("sb_publishable_") ? fallback : null;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const requestKey = request.headers.get("apikey");
  const publishableKey = requestKey?.startsWith("sb_publishable_") ? requestKey : getPublishableKey();
  const authorization = request.headers.get("Authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];

  if (!url || !publishableKey) return json({ error: "server_not_configured" }, 503);
  if (!token || token.startsWith("sb_")) return json({ error: "unauthorized" }, 401);

  const client = createClient(url, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { data: authData, error: authError } = await client.auth.getUser(token);
  if (authError || !authData?.user) return json({ error: "unauthorized" }, 401);

  const { data: context, error: contextError } = await client.rpc("admin_get_my_context");
  if (contextError) {
    console.error("Admin context lookup failed:", contextError.message);
    return json({ error: "admin_context_unavailable" }, 503);
  }
  if (!context?.is_admin) return json({ error: "admin_forbidden" }, 403);

  return json({
    is_admin: true,
    role_key: context.role_key,
    permissions: Array.isArray(context.permissions) ? context.permissions : [],
  });
});
