import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });
const allowedActions = new Set(["dashboard", "players", "characters", "ai", "wallet", "audit", "memberships", "automation", "chats"]);
const permissionFor: Record<string, string> = {
  dashboard: "dashboard.read", players: "players.read", characters: "characters.read",
  ai: "ai.read", wallet: "wallet.read", audit: "audit.read", memberships: "admin.memberships.read",
  automation: "automation.read", chats: "chats.read",
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = request.headers.get("apikey");
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "server_not_configured" }, 503);
  if (!token || token.startsWith("sb_")) return json({ error: "unauthorized" }, 401);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data: auth, error: authError } = await userClient.auth.getUser(token);
  if (authError || !auth?.user) return json({ error: "unauthorized" }, 401);

  let body: { action?: string } = {};
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const action = body.action || "dashboard";
  if (!allowedActions.has(action)) return json({ error: "invalid_action" }, 400);
  const permission = permissionFor[action];
  const { data: permitted, error: permissionError } = await userClient.rpc("admin_has_my_permission", { p_permission_key: permission });
  if (permissionError) return json({ error: "permission_check_unavailable" }, 503);
  if (permitted !== true) return json({ error: "admin_forbidden" }, 403);

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const limit = 50;
  try {
    if (action === "dashboard") {
      const [players, characters, sessions, messages, ai, wallet, jobs] = await Promise.all([
        admin.from("profiles").select("id", { count: "exact", head: true }),
        admin.from("characters").select("id", { count: "exact", head: true }).is("deleted_at", null),
        admin.from("chat_sessions").select("id", { count: "exact", head: true }).is("deleted_at", null),
        admin.from("chat_messages").select("id", { count: "exact", head: true }).is("deleted_at", null),
        admin.from("ai_generation_diagnostics").select("id", { count: "exact", head: true }),
        admin.from("wallet_accounts").select("user_id", { count: "exact", head: true }),
        admin.from("proactive_message_jobs").select("id", { count: "exact", head: true }),
      ]);
      const errors = [players, characters, sessions, messages, ai, wallet, jobs].filter(x => x.error);
      if (errors.length) throw new Error("dashboard_query_failed");
      return json({ action, metrics: {
        players: players.count ?? 0, characters: characters.count ?? 0,
        chat_sessions: sessions.count ?? 0, chat_messages: messages.count ?? 0,
        ai_generations: ai.count ?? 0, wallet_accounts: wallet.count ?? 0,
        proactive_jobs: jobs.count ?? 0,
      }, environment: "TEST", generated_at: new Date().toISOString() });
    }
    if (action === "players") {
      const { data, error } = await admin.from("profiles")
        .select("id,handle,nickname,status,created_at,membership_tier,membership_expires_at")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw new Error("players_query_failed");
      return json({ action, rows: data ?? [] });
    }
    if (action === "characters") {
      const { data, error } = await admin.from("characters")
        .select("id,name,title,visibility,review_status,created_at,first_published_at,deleted_at,creator_display_name")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw new Error("characters_query_failed");
      return json({ action, rows: data ?? [] });
    }
    if (action === "ai") {
      const { data, error } = await admin.from("ai_generation_diagnostics")
        .select("id,generation_type,status,model,provider,http_status,finish_reason,failure_stage,failure_code,usage,created_at")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw new Error("ai_query_failed");
      return json({ action, rows: data ?? [] });
    }
    if (action === "wallet") {
      const [accounts, transactions, testRequests] = await Promise.all([
        admin.from("wallet_accounts").select("user_id,diamonds,silver_coins,image_generation_vouchers,updated_at").order("updated_at", { ascending: false }).limit(limit),
        admin.from("wallet_transactions").select("id,user_id,currency_type,amount,biz_type,created_at").order("created_at", { ascending: false }).limit(limit),
        admin.from("diamond_test_purchase_requests").select("*").order("created_at", { ascending: false }).limit(limit),
      ]);
      if (accounts.error || transactions.error || testRequests.error) throw new Error("wallet_query_failed");
      return json({ action, accounts: accounts.data ?? [], transactions: transactions.data ?? [], test_requests: testRequests.data ?? [] });
    }
    if (action === "audit") {
      const { data, error } = await admin.schema("admin_private").from("audit_logs")
        .select("id,actor_email_snapshot,actor_role_snapshot,action_key,target_type,target_id,outcome,reason,metadata,created_at")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw new Error("audit_query_failed");
      return json({ action, rows: data ?? [] });
    }
    if (action === "memberships") {
      const [memberships, roles, assignments] = await Promise.all([
        admin.schema("admin_private").from("memberships")
          .select("user_id,role_key,is_active,valid_until,created_at,updated_at")
          .order("created_at", { ascending: false }).limit(limit),
        admin.schema("admin_private").from("roles")
          .select("role_key,display_name,description,is_system").order("display_name"),
        admin.schema("admin_private").from("role_permissions")
          .select("role_key,permission_key").order("role_key"),
      ]);
      if (memberships.error || roles.error || assignments.error) {
        throw new Error("admin_memberships_query_failed");
      }
      // The Auth schema is intentionally not exposed through PostgREST.
      // Use the server-only Auth Admin API for email and sign-in metadata.
      const { data: authUsers, error: authUsersError } = await admin.auth.admin.listUsers({
        page: 1, perPage: 500,
      });
      if (authUsersError) throw new Error("admin_memberships_auth_lookup_failed");
      const userById = new Map((authUsers.users ?? []).map((user: any) => [user.id, user]));
      const roleRows = roles.data ?? [];
      const permissionRows = assignments.data ?? [];
      const rows = (memberships.data ?? []).map((membership: any) => ({
        ...membership,
        email: userById.get(membership.user_id)?.email ?? null,
        last_sign_in_at: userById.get(membership.user_id)?.last_sign_in_at ?? null,
        role_display_name: roleRows.find((role: any) => role.role_key === membership.role_key)?.display_name ?? membership.role_key,
        permissions: permissionRows.filter((item: any) => item.role_key === membership.role_key).map((item: any) => item.permission_key),
      }));
      return json({ action, rows, roles: roleRows, permission_count: permissionRows.length });
    }
    if (action === "automation") {
      const [jobs, events, templates, affection, personality] = await Promise.all([
        admin.from("proactive_message_jobs")
          .select("id,user_id,character_id,job_kind,template_key,status,attempt_count,available_at,claimed_at,sent_at,cancelled_at,error_code,created_at,updated_at")
          .order("created_at", { ascending: false }).limit(limit),
        admin.from("proactive_message_event_catalog")
          .select("event_key,display_name,recurrence,month_number,day_number,is_enabled,selection_policy,updated_at")
          .order("month_number", { ascending: true }).order("day_number", { ascending: true }),
        admin.from("proactive_message_event_templates")
          .select("id,event_key,template_key,message_text,tone_tags,affection_min,affection_max,active,updated_at")
          .order("event_key", { ascending: true }).limit(limit),
        admin.from("proactive_message_affection_frequency")
          .select("band_key,affinity_min,affinity_max,baseline_interval_hours,enabled,updated_at")
          .order("affinity_min", { ascending: true }),
        admin.from("proactive_message_personality_frequency")
          .select("trait_key,interval_multiplier,enabled,updated_at")
          .order("trait_key", { ascending: true }),
      ]);
      if (jobs.error || events.error || templates.error || affection.error || personality.error) {
        throw new Error("automation_query_failed");
      }
      return json({
        action,
        jobs: jobs.data ?? [],
        events: events.data ?? [],
        templates: templates.data ?? [],
        affection_frequency: affection.data ?? [],
        personality_frequency: personality.data ?? [],
      });
    }
    if (action === "chats") {
      const [sessions, turnEvents, failures] = await Promise.all([
        admin.from("chat_sessions")
          .select("id,user_id,character_id,character_name,status,chat_mode,created_at,updated_at,deleted_at")
          .order("updated_at", { ascending: false }).limit(limit),
        admin.from("chat_turn_events")
          .select("event_id,turn_id,user_id,event_type,stage,error_code,retryable,attempt,duration_ms,http_status,created_at")
          .order("created_at", { ascending: false }).limit(limit),
        admin.from("roleplay_generation_failure_events")
          .select("turn_id,user_id,failure_code,created_at")
          .order("created_at", { ascending: false }).limit(limit),
      ]);
      if (sessions.error || turnEvents.error || failures.error) {
        throw new Error("chat_diagnostics_query_failed");
      }
      // Do not expose message bodies or private conversation content in this view.
      return json({
        action,
        sessions: sessions.data ?? [],
        turn_events: turnEvents.data ?? [],
        generation_failures: failures.data ?? [],
      });
    }
    return json({ error: "invalid_action" }, 400);
  } catch (error) {
    console.error("admin-data read failed", { action, message: error instanceof Error ? error.message : "unknown" });
    return json({ error: "admin_data_unavailable", action }, 503);
  }
});
