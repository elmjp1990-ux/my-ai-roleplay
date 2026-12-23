import type { AiProviderResult } from "./ai-provider-result.ts";

/**
 * A provider returned an explicit error or unusable output, so no character
 * reply can be delivered from this attempt. Try the idempotent wallet refund;
 * the database refuses it if the exact assistant reply was already persisted.
 * Transport exceptions are handled separately and use the same guarded refund.
 */
export type ProviderFailureAction = "refund";

export function classifyProviderFailure(
  _result: Extract<AiProviderResult, { kind: "provider_error" | "empty_output" }>,
  _httpStatus: number,
): ProviderFailureAction {
  return "refund";
}
