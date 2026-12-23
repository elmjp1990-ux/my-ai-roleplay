import { assertEquals } from "jsr:@std/assert";
import type { AiProviderResult } from "./ai-provider-result.ts";
import { classifyProviderFailure } from "./provider-failure-policy.ts";

const providerError = (retryable: boolean): Extract<AiProviderResult, {kind:"provider_error"}> => ({
  kind: "provider_error",
  retryable,
  code: "provider_http_error",
});

Deno.test("HTTP 429 is refunded instead of silently retrying the same turn", () => {
  assertEquals(classifyProviderFailure(providerError(true), 429), "refund");
});

Deno.test("HTTP 408 timeout attempts an idempotent refund", () => {
  assertEquals(classifyProviderFailure(providerError(true), 408), "refund");
});

Deno.test("retryable HTTP 409 attempts an idempotent refund", () => {
  assertEquals(classifyProviderFailure(providerError(true), 409), "refund");
});

Deno.test("retryable provider 5xx attempts an idempotent refund", () => {
  assertEquals(classifyProviderFailure(providerError(true), 503), "refund");
});

Deno.test("empty HTTP 200 output attempts an idempotent refund", () => {
  assertEquals(classifyProviderFailure({kind:"empty_output"}, 200), "refund");
});

Deno.test("non-retryable provider 4xx also attempts a guarded refund", () => {
  assertEquals(classifyProviderFailure(providerError(false), 400), "refund");
});
