import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const headers = { "Content-Type": "application/json" };
const MAX_BATCH = 10;

type Job = {
  job_id: string;
  session_id: string;
  job_kind: string;
  template_key: string | null;
  attempt_count: number;
};

function safeBatchSize(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) ? Math.max(1, Math.min(MAX_BATCH, n)) : 5;
}

async function run(admin: any, batchSize: number, sendEnabled: boolean) {
  const { data: jobs, error: claimError } = await admin.rpc("claim_proactive_message_jobs", {
    p_batch_size: batchSize,
    p_lease_seconds: 600,
  });
  if (claimError) throw new Error("proactive_job_claim_failed");
  const results: Array<Record<string, unknown>> = [];

  for (const raw of jobs || []) {
    const job = raw as Job;
    try {
      if (job.job_kind !== "template" || !job.template_key) {
        await admin.from("proactive_message_jobs").update({
          status: "failed", error_code: "unsupported_job_kind", updated_at: new Date().toISOString(),
        }).eq("id", job.job_id).eq("status", "claimed");
        results.push({ job_id: job.job_id, status: "failed", reason: "unsupported_job_kind" });
        continue;
      }

      const { data: template, error: templateError } = await admin.from("proactive_message_event_templates")
        .select("message_text,active").eq("template_key", job.template_key).eq("active", true).maybeSingle();
      if (templateError || !template?.message_text) {
        await admin.from("proactive_message_jobs").update({
          status: "failed", error_code: "template_unavailable", updated_at: new Date().toISOString(),
        }).eq("id", job.job_id).eq("status", "claimed");
        results.push({ job_id: job.job_id, status: "failed", reason: "template_unavailable" });
        continue;
      }

      const { data: updated, error: updateError } = await admin.from("proactive_message_jobs").update({
        status: "generated",
        generated_content: template.message_text,
        error_code: null,
        updated_at: new Date().toISOString(),
      }).eq("id", job.job_id).eq("status", "claimed").select("id").maybeSingle();
      if (updateError || !updated) {
        results.push({ job_id: job.job_id, status: "lease_lost_or_update_failed" });
        continue;
      }

      // Sending is opt-in only. Default worker invocation prepares durable generated
      // jobs for dry-run/review; the finalizer independently rechecks all suppression gates.
      if (sendEnabled) {
        const { data: messageId, error: finalizeError } = await admin.rpc("finalize_proactive_message_job", {
          p_job_id: job.job_id,
        });
        if (finalizeError) {
          results.push({ job_id: job.job_id, status: "generated_send_failed" });
          continue;
        }
        results.push({ job_id: job.job_id, status: messageId ? "sent" : "suppressed" });
      } else {
        results.push({ job_id: job.job_id, status: "generated_dry_run" });
      }
    } catch {
      results.push({ job_id: job.job_id, status: "item_error" });
    }
  }
  return { scan: scan?.[0] ?? null, claimed: (jobs || []).length, send_enabled: sendEnabled, results };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers });
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!serviceRoleKey || req.headers.get("Authorization") !== "Bearer " + serviceRoleKey) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers });
  }
  const url = Deno.env.get("SUPABASE_URL");
  if (!url) return new Response(JSON.stringify({ error: "supabase_url_missing" }), { status: 500, headers });
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const body = await req.json().catch(() => ({}));
  const sendEnabled = Deno.env.get("POYOZZ_PROACTIVE_SEND_ENABLED") === "true";
  try {
    return new Response(JSON.stringify(await run(admin, safeBatchSize(body?.batch_size), sendEnabled)), { status: 200, headers });
  } catch (error) {
    const code = error instanceof Error ? error.message : "unknown_worker_error";
    return new Response(JSON.stringify({ error: code.slice(0, 180) }), { status: 500, headers });
  }
});

export { run, safeBatchSize };
