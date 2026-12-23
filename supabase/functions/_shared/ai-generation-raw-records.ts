type AiGenerationRawRecord = {
  generationId: string;
  featureType: string;
  userId?: string | null;
  provider?: string | null;
  model?: string | null;
  providerRequestId?: string | null;
  requestPrompt?: string | null;
  rawOutputText?: string | null;
  rawResponseBody?: string | null;
  status: "success" | "failed" | "timeout" | "rejected" | "pending";
  errorCode?: string | null;
};

/** Restricted raw request/response archive. Retention is enforced by expires_at and purge function. */
export async function recordAiGenerationRaw(admin: any, input: AiGenerationRawRecord): Promise<void> {
  try {
    const responseBody = input.rawResponseBody || null;
    const maxBodyChars = 250000;
    const { error } = await admin.from("ai_generation_raw_records").insert({
      generation_id: input.generationId,
      feature_type: input.featureType.slice(0, 80),
      user_id: input.userId || null,
      provider: input.provider?.slice(0, 100) || null,
      model: input.model?.slice(0, 160) || null,
      provider_request_id: input.providerRequestId?.slice(0, 160) || null,
      request_prompt: input.requestPrompt?.slice(0, 100000) || null,
      raw_output_text: input.rawOutputText?.slice(0, 100000) || null,
      raw_response_body: responseBody?.slice(0, maxBodyChars) || null,
      response_body_truncated: Boolean(responseBody && responseBody.length > maxBodyChars),
      status: input.status,
      error_code: input.errorCode?.slice(0, 160) || null,
    });
    if (error) console.warn("ai_generation_raw_write_failed", { code: error.code || "database_error", feature_type: input.featureType });
  } catch {
    console.warn("ai_generation_raw_write_failed", { code: "write_exception", feature_type: input.featureType });
  }
}
