import { withSupabase } from "npm:@supabase/server@1";
import { runAiGenerationRetention } from "../_shared/ai-generation-retention-worker.ts";

export default {
  fetch: withSupabase({ auth: "secret:default" }, async (request, ctx) => {
    if (request.method !== "POST") {
      return Response.json({ error: "method_not_allowed" }, { status: 405 });
    }

    // Supabase validates the named Secret Key before this handler runs.
    // This worker intentionally exposes only the 30-day AI-content redaction RPC.
    const supabase = ctx.supabaseAdmin;
    if (!supabase) {
      return Response.json({ error: "worker_admin_context_missing" }, { status: 500 });
    }

    const result = await runAiGenerationRetention(async (limit) =>
      await supabase.rpc("purge_expired_account_deletion_ai_generation_content", {
        p_limit: limit,
      })
    );

    if (!result.ok) {
      console.error("ai_generation_retention_worker_failed", { code: result.code });
      return Response.json({
        error: "ai_generation_retention_failed",
        code: result.code,
      }, { status: 500 });
    }

    return Response.json({
      ok: true,
      aiArchiveRowsRedacted: result.redacted,
    });
  }),
};
