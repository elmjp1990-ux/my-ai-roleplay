type DbRow = Record<string, unknown>;

/**
 * Record a provider incident once per logical turn. The database helper is
 * idempotent so a later refund/settlement trigger cannot double-count it.
 * Logging failures must never alter the user's generation or wallet outcome.
 */
export async function recordRoleplayGenerationFailureOnce(
  admin: any,
  userId: string,
  turnId: string,
  failureCode: string,
): Promise<void> {
  if (!userId || !turnId || !failureCode) return;
  try {
    const { error } = await admin.rpc("record_roleplay_generation_failure_once", {
      p_user_id: userId,
      p_failure_code: failureCode,
      p_turn_id: turnId,
    });
    if (error) {
      console.warn("roleplay_generation_failure_record_failed", {
        code: error.code || "database_error",
        failureCode,
      });
    }
  } catch {
    console.warn("roleplay_generation_failure_record_failed", {
      code: "rpc_exception",
      failureCode,
    });
  }
}
