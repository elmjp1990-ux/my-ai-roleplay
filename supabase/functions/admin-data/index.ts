import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });
const allowedActions = new Set(["dashboard", "players", "characters", "ai", "wallet", "audit", "memberships", "automation", "chats", "payments", "content", "content_save", "assets", "system"]);
const permissionFor: Record<string, string> = {
  dashboard: "dashboard.read", players: "players.read", characters: "characters.read",
  ai: "ai.read", wallet: "wallet.read", audit: "audit.read", memberships: "admin.memberships.read",
  automation: "automation.read", chats: "chats.read", payments: "payments.read", content: "content.read", content_save: "content.manage", assets: "assets.read", system: "system.read",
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
      const [{ data, error }, { data: authUsers, error: authError }] = await Promise.all([
        admin.from("profiles")
          .select("id,handle,nickname,status,created_at,membership_tier,membership_expires_at")
          .order("created_at", { ascending: false }).limit(limit),
        admin.auth.admin.listUsers({ page: 1, perPage: 500 }),
      ]);
      if (error || authError) throw new Error("players_query_failed");
      const authById = new Map((authUsers.users ?? []).map((user: any) => [user.id, user]));
      const rows = (data ?? []).map((profile: any) => {
        const authUser: any = authById.get(profile.id);
        return { ...profile, email: authUser?.email ?? null, last_sign_in_at: authUser?.last_sign_in_at ?? null, auth_created_at: authUser?.created_at ?? null };
      });
      const { data: loginEvents, error: loginError } = await admin.schema("admin_private").from("player_login_events")
        .select("id,user_id,auth_session_id,login_at,ip_address,user_agent,auth_tag")
        .order("login_at", { ascending: false }).limit(200);
      if (loginError) throw new Error("player_login_events_query_failed");
      const loginRows = (loginEvents ?? []).map((event: any) => {
        const authUser: any = authById.get(event.user_id);
        return { ...event, email: authUser?.email ?? null };
      });
      return json({ action, rows, login_events: loginRows, login_history_note: "登入事件由 Supabase Auth session 建立時記錄；此紀錄涵蓋成功建立的登入 session，不包含密碼錯誤等未建立 session 的失敗嘗試。" });
    }
    if (action === "characters") {
      const { data, error } = await admin.from("characters")
        .select("id,name,title,visibility,review_status,created_at,first_published_at,deleted_at,creator_display_name")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw new Error("characters_query_failed");
      return json({ action, rows: data ?? [] });
    }
    if (action === "ai") {
      const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
      const [recent, windowRows] = await Promise.all([
        admin.from("ai_generation_diagnostics")
          .select("id,generation_type,status,model,provider,http_status,finish_reason,failure_stage,failure_code,usage,created_at")
          .order("created_at", { ascending: false }).limit(limit),
        admin.from("ai_generation_diagnostics")
          .select("generation_type,status,usage,created_at")
          .gte("created_at", since).order("created_at", { ascending: false }).limit(10000),
      ]);
      if (recent.error || windowRows.error) throw new Error("ai_query_failed");
      const summaryRows = windowRows.data ?? [];
      const sum = (key: string) => summaryRows.reduce((total: number, row: any) =>
        total + Number(row.usage?.[key] ?? 0), 0);
      const costRows = summaryRows.filter((row: any) => Number.isFinite(Number(row.usage?.cost)));
      const summary = {
        generation_count: summaryRows.length,
        cost_usd: costRows.reduce((total: number, row: any) => total + Number(row.usage.cost), 0),
        cost_reported_count: costRows.length,
        total_tokens: sum("total_tokens"),
        prompt_tokens: sum("prompt_tokens"),
        completion_tokens: sum("completion_tokens"),
        failed_count: summaryRows.filter((row: any) => row.status !== "completed" && row.status !== "success").length,
        window_days: 14,
        capped_at_10000: summaryRows.length === 10000,
      };
      const rows = (recent.data ?? []).map((row: any) => ({
        id: row.id,
        generation_type: row.generation_type,
        status: row.status,
        model: row.model,
        provider: row.provider,
        cost_usd: row.usage?.cost ?? null,
        prompt_tokens: row.usage?.prompt_tokens ?? null,
        completion_tokens: row.usage?.completion_tokens ?? null,
        total_tokens: row.usage?.total_tokens ?? null,
        http_status: row.http_status,
        finish_reason: row.finish_reason,
        failure_stage: row.failure_stage,
        failure_code: row.failure_code,
        created_at: row.created_at,
      }));
      return json({ action, summary, rows });
    }
    if (action === "wallet") {
      const [accounts, transactions, testRequests, profiles] = await Promise.all([
        admin.from("wallet_accounts").select("user_id,diamonds,silver_coins,image_generation_vouchers,updated_at").order("updated_at", { ascending: false }).limit(limit),
        admin.from("wallet_transactions").select("id,user_id,currency_type,amount,biz_type,reference_id,created_at").order("created_at", { ascending: false }).limit(limit),
        admin.from("diamond_test_purchase_requests").select("request_id,user_id,package_code,price_twd,base_diamonds,bonus_diamonds,created_at").order("created_at", { ascending: false }).limit(limit),
        admin.from("profiles").select("id,handle,nickname").limit(1000),
      ]);
      if (accounts.error || transactions.error || testRequests.error || profiles.error) throw new Error("wallet_query_failed");
      const profileById = new Map((profiles.data ?? []).map((profile: any) => [profile.id, profile]));
      const identify = (row: any) => {
        const profile: any = profileById.get(row.user_id);
        return { ...row, player_handle: profile?.handle ?? null, player_nickname: profile?.nickname ?? null };
      };
      return json({ action, accounts: (accounts.data ?? []).map(identify), transactions: (transactions.data ?? []).map(identify), test_requests: (testRequests.data ?? []).map(identify) });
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
    if (action === "payments") {
      const [requests, settings] = await Promise.all([
        admin.from("diamond_test_purchase_requests")
          .select("request_id,user_id,package_code,price_twd,base_diamonds,bonus_diamonds,created_at")
          .order("created_at", { ascending: false }).limit(limit),
        admin.from("diamond_test_purchase_settings").select("singleton,enabled,updated_at"),
      ]);
      if (requests.error || settings.error) throw new Error("payments_test_data_query_failed");
      const byDay = new Map<string, { date: string; request_count: number; unique_players: Set<string>; requested_amount_twd: number }>();
      for (const row of requests.data ?? []) {
        const date = String(row.created_at).slice(0, 10);
        const current = byDay.get(date) ?? { date, request_count: 0, unique_players: new Set<string>(), requested_amount_twd: 0 };
        current.request_count += 1;
        current.unique_players.add(row.user_id);
        current.requested_amount_twd += Number(row.price_twd ?? 0);
        byDay.set(date, current);
      }
      const dailyTestSummary = [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date)).map(row => ({
        date: row.date, request_count: row.request_count, unique_players: row.unique_players.size,
        requested_amount_twd: row.requested_amount_twd,
      }));
      return json({ action, test_purchase_requests: requests.data ?? [], test_settings: settings.data ?? [], daily_test_summary: dailyTestSummary, data_scope: "TEST_REQUESTS_NOT_CONFIRMED_PAYMENTS" });
    }
    if (action === "content") {
      const [events, templates, siteContent, players] = await Promise.all([
        admin.from("proactive_message_event_catalog")
          .select("event_key,display_name,recurrence,month_number,day_number,is_enabled,selection_policy,updated_at")
          .order("month_number", { ascending: true }).order("day_number", { ascending: true }),
        admin.from("proactive_message_event_templates")
          .select("id,event_key,template_key,message_text,tone_tags,affection_min,affection_max,active,updated_at")
          .order("event_key", { ascending: true }).limit(500),
        admin.rpc("admin_site_content_list"),
        admin.from("profiles")
          .select("id,handle,nickname,status")
          .order("created_at", { ascending: false }).limit(500),
      ]);
      if (events.error || templates.error || siteContent.error || players.error) {
        console.error("admin content query failed", { events: events.error?.message, templates: templates.error?.message, siteContent: siteContent.error?.message, players: players.error?.message });
        throw new Error("content_query_failed");
      }
      return json({ action, event_catalog: events.data ?? [], message_templates: templates.data ?? [], site_content_items: siteContent.data ?? [], target_players: players.data ?? [] });
    }
    if (action === "content_save") {
      const item = (body as Record<string, unknown>).item as Record<string, unknown> | undefined;
      if (!item || !["explore_banner", "system_announcement", "activity"].includes(String(item.item_type))) return json({ error: "invalid_content_item" }, 400);
      const title = String(item.title ?? "").trim().slice(0, 120);
      const bodyText = String(item.body ?? "").trim().slice(0, 5000);
      if (!title) return json({ error: "content_title_required" }, 400);
      const status = String(item.status ?? "draft");
      if (!["draft", "scheduled", "published", "archived"].includes(status)) return json({ error: "invalid_status" }, 400);
      const targetType = String(item.target_type ?? "all");
      if (!["all", "selected"].includes(targetType)) return json({ error: "invalid_target" }, 400);
      if (item.target_user_ids !== undefined && !Array.isArray(item.target_user_ids)) return json({ error: "invalid_target_user_ids" }, 400);
      const rawTargetIds = Array.isArray(item.target_user_ids) ? item.target_user_ids : [];
      if (rawTargetIds.length > 500 || rawTargetIds.some(v => typeof v !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v))) return json({ error: "invalid_target_user_ids" }, 400);
      const targetIds = targetType === "selected" ? [...new Set(rawTargetIds as string[])] : [];
      if (targetType === "selected" && !targetIds.length) return json({ error: "target_players_required" }, 400);
      if (targetType === "selected") {
        const { data: matchedPlayers, error: playerLookupError } = await admin.from("profiles")
          .select("id").in("id", targetIds);
        if (playerLookupError) throw new Error("content_target_lookup_failed");
        if ((matchedPlayers ?? []).length !== targetIds.length) return json({ error: "target_players_not_found" }, 400);
      }
      const startsAt = item.starts_at ? new Date(String(item.starts_at)) : null;
      const endsAt = item.ends_at ? new Date(String(item.ends_at)) : null;
      if (status === "published" && !startsAt) return json({ error: "published_start_time_required" }, 400);
      if (startsAt && Number.isNaN(startsAt.getTime())) return json({ error: "invalid_start_time" }, 400);
      if (endsAt && Number.isNaN(endsAt.getTime())) return json({ error: "invalid_end_time" }, 400);
      if (startsAt && endsAt && endsAt <= startsAt) return json({ error: "end_time_must_follow_start_time" }, 400);
      if (status === "scheduled") return json({ error: "scheduled_status_requires_published_with_start_time" }, 400);
      const row = {
        item_type: String(item.item_type), title, body: bodyText,
        image_url: String(item.image_url ?? "").trim().slice(0, 2048) || null,
        cta_text: String(item.cta_text ?? "").trim().slice(0, 40) || null,
        cta_url: String(item.cta_url ?? "").trim().slice(0, 2048) || null,
        target_type: targetType, target_user_ids: targetIds, status,
        display_order: Math.max(-10000, Math.min(10000, Number(item.display_order) || 0)),
        starts_at: startsAt?.toISOString() ?? null,
        ends_at: endsAt?.toISOString() ?? null,
        updated_by: auth.user.id, updated_at: new Date().toISOString(),
      };
      const result = await admin.rpc("admin_site_content_save", { p_item: { ...row, id: item.id || null }, p_actor_id: auth.user.id });
      if (result.error || !result.data) {
        console.error("admin content save failed", result.error?.message);
        throw new Error("content_save_failed");
      }
      return json({ action, id: result.data, saved: true, status });
    }
    if (action === "assets") {
      const [characterJobs, chatJobs] = await Promise.all([
        admin.from("character_asset_cleanup_jobs")
          .select("id,bucket_id,object_path,owner_id,character_id,status,attempts,available_at,claimed_at,completed_at,last_error,created_at,updated_at")
          .order("created_at", { ascending: false }).limit(limit),
        admin.from("chat_storage_deletion_jobs")
          .select("id,deletion_job_id,bucket_id,object_path,resource_type,resource_id,owner_id,status,attempt_count,next_attempt_at,lease_until,last_error_code,created_at,updated_at")
          .order("created_at", { ascending: false }).limit(limit),
      ]);
      if (characterJobs.error || chatJobs.error) throw new Error("assets_queue_query_failed");
      return json({ action, character_cleanup_jobs: characterJobs.data ?? [], chat_storage_jobs: chatJobs.data ?? [] });
    }
    if (action === "system") {
      const [checkin, purchase, deletion] = await Promise.all([
        admin.from("daily_checkin_settings").select("id,reward_silver,enabled,updated_at"),
        admin.from("diamond_test_purchase_settings").select("singleton,enabled,updated_at"),
        admin.from("account_deletion_settings").select("singleton,grace_period,updated_at"),
      ]);
      if (checkin.error || purchase.error || deletion.error) throw new Error("system_settings_query_failed");
      return json({ action, daily_checkin: checkin.data ?? [], test_purchase: purchase.data ?? [], account_deletion: deletion.data ?? [] });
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
