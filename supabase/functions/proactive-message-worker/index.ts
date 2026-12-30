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

function retryAvailableAt(attemptCount: number): string {
  const boundedAttempt = Math.max(1, Math.min(5, Math.trunc(Number(attemptCount) || 1)));
  const delayMinutes = Math.min(60, 2 ** (boundedAttempt - 1));
  return new Date(Date.now() + delayMinutes * 60_000).toISOString();
}

async function markFailed(admin: any, job: Job, errorCode: string) {
  await admin.from("proactive_message_jobs").update({
    status: "failed",
    error_code: errorCode.slice(0, 100),
    available_at: retryAvailableAt(job.attempt_count),
    updated_at: new Date().toISOString(),
  }).eq("id", job.job_id).in("status", ["claimed", "generated"]);
}

async function run(admin: any, batchSize: number, sendEnabled: boolean) {
  // Discover candidates in one bounded database batch before claiming durable jobs.
  // A larger scan batch reduces per-invocation overhead without any model/provider call.
  const scanBatchSize = Math.min(200, Math.max(20, batchSize * 20));
  const { data: scan, error: scanError } = await admin.rpc("scan_and_queue_proactive_calendar_jobs", {
    p_batch_size: scanBatchSize,
  });
  if (scanError) throw new Error("proactive_candidate_scan_failed");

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
        await markFailed(admin, job, "unsupported_job_kind");
        results.push({ job_id: job.job_id, status: "failed", reason: "unsupported_job_kind" });
        continue;
      }

      const { data: template, error: templateError } = await admin.from("proactive_message_event_templates")
        .select("message_text,active").eq("template_key", job.template_key).eq("active", true).maybeSingle();
      if (templateError || !template?.message_text) {
        await markFailed(admin, job, "template_unavailable");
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
          await markFailed(admin, job, "finalize_rpc_failed");
          results.push({ job_id: job.job_id, status: "retry_scheduled" });
          continue;
        }
        results.push({ job_id: job.job_id, status: messageId ? "sent" : "suppressed" });
      } else {
        results.push({ job_id: job.job_id, status: "generated_dry_run" });
      }
    } catch {
      await markFailed(admin, job, "worker_item_error").catch(() => undefined);
      results.push({ job_id: job.job_id, status: "retry_scheduled" });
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
  // One authoritative fail-closed switch shared with the pg_cron scheduler.\n  const { data: sendFlag, error: sendFlagError } = await admin.rpc("is_proactive_message_send_enabled");\n  const sendEnabled = !sendFlagError && sendFlag === true;
  try {
    return new Response(JSON.stringify(await run(admin, safeBatchSize(body?.batch_size), sendEnabled)), { status: 200, headers });
  } catch (error) {
    const code = error instanceof Error ? error.message : "unknown_worker_error";
    return new Response(JSON.stringify({ error: code.slice(0, 180) }), { status: 500, headers });
  }
});

export { run, safeBatchSize, retryAvailableAt };
