export const AI_GENERATION_RETENTION_BATCH_SIZE = 500;

type PurgeResult = {
  data: unknown;
  error: unknown | null;
};

export type AiGenerationRetentionResult =
  | { ok: true; redacted: number }
  | { ok: false; code: string };

function safeErrorCode(error: unknown): string {
  if (error && typeof error === "object") {
    const value = "code" in error ? (error as { code?: unknown }).code
      : "name" in error ? (error as { name?: unknown }).name
      : undefined;
    if (typeof value === "string" && value.length > 0) {
      return value.replace(/[^a-zA-Z0-9:_-]/g, "").slice(0, 100) ||
        "ai_archive_retention_failed";
    }
  }
  return "ai_archive_retention_failed";
}

/**
 * Runs only the narrowly scoped 30-day AI archive redaction RPC.
 * It must never claim account-deletion work or call Auth Admin / Storage.
 */
export async function runAiGenerationRetention(
  purgeExpired: (limit: number) => Promise<PurgeResult>,
): Promise<AiGenerationRetentionResult> {
  let result: PurgeResult;
  try {
    result = await purgeExpired(AI_GENERATION_RETENTION_BATCH_SIZE);
  } catch (error) {
    return { ok: false, code: safeErrorCode(error) };
  }

  if (result.error) {
    return { ok: false, code: safeErrorCode(result.error) };
  }

  const redacted = Number(result.data ?? 0);
  if (
    !Number.isSafeInteger(redacted) ||
    redacted < 0 ||
    redacted > AI_GENERATION_RETENTION_BATCH_SIZE
  ) {
    return { ok: false, code: "invalid_ai_archive_redaction_count" };
  }

  return { ok: true, redacted };
}
