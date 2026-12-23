type AiGenerationCostRecord = {
  generationId: string;
  featureType: string;
  userId?: string | null;
  provider?: string | null;
  model?: string | null;
  providerRequestId?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  costUsd?: number | null;
  status: "success" | "failed" | "timeout" | "rejected" | "pending";
  billingStatus: "confirmed" | "pending" | "unavailable";
  durationMs?: number | null;
  errorCode?: string | null;
  metadata?: Record<string, unknown>;
};

/** One normalized row per provider request. Logging is best-effort and never alters generation or refund behavior. */
export async function recordAiGenerationCost(admin: any, input: AiGenerationCostRecord): Promise<void> {
  const safeInt = (value: unknown): number | null => {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  };
  const safeCost = (value: unknown): number | null => {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  try {
    const { error } = await admin.from("ai_generation_cost_ledger").insert({
      generation_id: input.generationId,
      feature_type: input.featureType.slice(0, 80),
      user_id: input.userId || null,
      provider: input.provider?.slice(0, 100) || null,
      model: input.model?.slice(0, 160) || null,
      provider_request_id: input.providerRequestId?.slice(0, 160) || null,
      input_tokens: safeInt(input.inputTokens),
      output_tokens: safeInt(input.outputTokens),
      total_tokens: safeInt(input.totalTokens),
      cost_usd: safeCost(input.costUsd),
      status: input.status,
      billing_status: input.billingStatus,
      duration_ms: safeInt(input.durationMs),
      error_code: input.errorCode?.slice(0, 160) || null,
      metadata: input.metadata || {},
      completed_at: new Date().toISOString(),
    });
    if (error) console.warn("ai_generation_cost_write_failed", { code: error.code || "database_error", feature_type: input.featureType });
  } catch {
    console.warn("ai_generation_cost_write_failed", { code: "write_exception", feature_type: input.featureType });
  }
}
