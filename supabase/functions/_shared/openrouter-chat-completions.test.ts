import { assertEquals } from "jsr:@std/assert";
import { buildOpenRouterProviderOptions } from "./openrouter-provider-policy.ts";
import { requestOpenRouterChatCompletion } from "./openrouter-chat-completions.ts";

Deno.test("shared OpenRouter transport applies model options, privacy policy and normalizes response metadata", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const ledgerRows: Record<string, unknown>[] = [];
  const rawRows: Record<string, unknown>[] = [];
  const telemetryAdmin = { from: (table: string) => ({ insert: async (row: Record<string, unknown>) => { (table === "ai_generation_cost_ledger" ? ledgerRows : rawRows).push(row); return { error: null }; } }) };
  globalThis.fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(JSON.stringify({
      id: "request-123",
      provider: "deepinfra",
      model: "openai/gpt-oss-20b",
      choices: [{ message: { content: '{"summary":"ok"}' } }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    }), {
      status: 200,
      headers: { "Content-Type": "application/json", "x-request-id": "gateway-123" },
    });
  };

  try {
    const result = await requestOpenRouterChatCompletion({
      messages: [{ role: "user", content: "summarize" }],
      apiKey: "test-key",
      model: "openai/gpt-oss-20b",
      timeoutMs: 45_000,
      temperature: 0.2,
      responseFormat: { type: "json_object" },
      telemetryAdmin, telemetryUserId: "test-user", telemetryFeatureType: "test_chat",
    });

    assertEquals(ledgerRows.length, 1, "every provider request must emit one cost record");
    assertEquals(rawRows.length, 1, "every provider request must emit one raw prompt/output record");
    assertEquals(ledgerRows[0].feature_type, "test_chat");
    assertEquals(ledgerRows[0].provider_request_id, "gateway-123");
    assertEquals(rawRows[0].request_prompt, "USER:\nsummarize");
    assertEquals(rawRows[0].raw_output_text, '{"summary":"ok"}');
    assertEquals(capturedUrl, "https://openrouter.ai/api/v1/chat/completions");
    assertEquals(capturedInit?.method, "POST");
    const headers = new Headers(capturedInit?.headers);
    assertEquals(headers.get("Authorization"), "Bearer test-key");
    const body = JSON.parse(String(capturedInit?.body));
    assertEquals(body.model, "openai/gpt-oss-20b");
    assertEquals(body.temperature, 0.2);
    assertEquals(body.max_tokens, undefined, "roleplay transport must not add a local output-token ceiling");
    assertEquals(body.response_format, { type: "json_object" });
    assertEquals(body.provider, { ...buildOpenRouterProviderOptions(), require_parameters: true });
    assertEquals(body.messages, [{ role: "user", content: "summarize" }]);
    assertEquals(result.result, { kind: "generated", text: '{"summary":"ok"}' });
    assertEquals(result.httpStatus, 200);
    assertEquals(result.requestId, "gateway-123");
    assertEquals(result.provider, "deepinfra");
    assertEquals(result.model, "openai/gpt-oss-20b");
    assertEquals(result.usage.total_tokens, 20);
    assertEquals(JSON.parse(result.rawResponseBody).choices[0].message.content, '{"summary":"ok"}');
  } finally {
    globalThis.fetch = originalFetch;
  }
});


Deno.test("transient DeepInfra failures retry once through Inference.net without widening provider policy", async () => {
  const originalFetch = globalThis.fetch;
  const capturedBodies: Record<string, unknown>[] = [];
  let call = 0;
  globalThis.fetch = async (_input, init) => {
    call += 1;
    capturedBodies.push(JSON.parse(String(init?.body)));
    if (call === 1) {
      return new Response(JSON.stringify({
        error: { code: "engine_overloaded", message: "upstream provider is overloaded" },
      }), {
        status: 429,
        headers: { "Content-Type": "application/json", "x-request-id": "deepinfra-429" },
      });
    }
    return new Response(JSON.stringify({
      id: "inference-request",
      provider: "inference-net",
      model: "deepseek/deepseek-v4-flash-20260423",
      choices: [{ message: { content: "備援供應商正常回覆" } }],
      usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
    }), {
      status: 200,
      headers: { "Content-Type": "application/json", "x-request-id": "inference-200" },
    });
  };

  try {
    const result = await requestOpenRouterChatCompletion({
      messages: [{ role: "user", content: "test fallback" }],
      apiKey: "test-key",
      timeoutMs: 1_000,
    });

    assertEquals(call, 2);
    assertEquals(capturedBodies.map((body) => body.provider), [
      { only: ["deepinfra"], allow_fallbacks: false, data_collection: "allow" },
      { only: ["inference-net"], allow_fallbacks: false, data_collection: "allow" },
    ]);
    assertEquals(capturedBodies[0].model, "deepseek/deepseek-v4-flash-20260423");
    assertEquals(capturedBodies[1].model, "deepseek/deepseek-v4-flash-20260423");
    assertEquals(result.result, { kind: "generated", text: "備援供應商正常回覆" });
    assertEquals(result.provider, "inference-net");
    assertEquals(result.requestId, "inference-200");
    assertEquals(result.usage.total_tokens, 22);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("non-transient provider errors do not switch providers", async () => {
  const originalFetch = globalThis.fetch;
  let call = 0;
  globalThis.fetch = async (_input, init) => {
    call += 1;
    const body = JSON.parse(String(init?.body));
    assertEquals(body.provider.only, ["deepinfra"]);
    return new Response(JSON.stringify({
      error: { code: "invalid_request", message: "invalid request" },
    }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const result = await requestOpenRouterChatCompletion({
      messages: [{ role: "user", content: "invalid request test" }],
      apiKey: "test-key",
      timeoutMs: 1_000,
    });
    assertEquals(call, 1);
    assertEquals(result.result.kind, "provider_error");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test("content refusals do not switch providers", async () => {
  const originalFetch = globalThis.fetch;
  let call = 0;
  globalThis.fetch = async (_input, init) => {
    call += 1;
    const body = JSON.parse(String(init?.body));
    assertEquals(body.provider.only, ["deepinfra"]);
    return new Response(JSON.stringify({
      provider: "deepinfra",
      choices: [{ message: { refusal: "blocked by provider policy", content: "" }, finish_reason: "stop" }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const result = await requestOpenRouterChatCompletion({
      messages: [{ role: "user", content: "refusal test" }],
      apiKey: "test-key",
      timeoutMs: 1_000,
    });
    assertEquals(call, 1);
    assertEquals(result.result, { kind: "content_rejected", reason: "provider_refusal" });
    assertEquals(result.rawRefusalText, "blocked by provider policy");
    assertEquals(result.rawResponseBody.includes("blocked by provider policy"), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


Deno.test("ambiguous generic 5xx provider outcomes do not trigger a second billed request", async () => {
  const originalFetch = globalThis.fetch;
  let call = 0;
  globalThis.fetch = async (_input, init) => {
    call += 1;
    const body = JSON.parse(String(init?.body));
    assertEquals(body.provider.only, ["deepinfra"]);
    return new Response(JSON.stringify({
      error: { code: "http_503", message: "upstream response unavailable" },
    }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const result = await requestOpenRouterChatCompletion({
      messages: [{ role: "user", content: "ambiguous 503 test" }],
      apiKey: "test-key",
      timeoutMs: 1_000,
    });
    assertEquals(call, 1);
    assertEquals(result.httpStatus, 503);
    assertEquals(result.result.kind, "provider_error");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


Deno.test("GPT OSS summary routing stays on approved DeepInfra when Inference.net does not serve the model", async () => {
  const originalFetch = globalThis.fetch;
  let call = 0;
  let capturedProvider: unknown = null;
  globalThis.fetch = async (_input, init) => {
    call += 1;
    capturedProvider = JSON.parse(String(init?.body)).provider;
    return new Response(JSON.stringify({ error: { code: "engine_overloaded", message: "temporary provider capacity issue" } }), {
      status: 429, headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const result = await requestOpenRouterChatCompletion({
      messages: [{ role: "user", content: "summarize" }],
      apiKey: "test-key", model: "openai/gpt-oss-20b",
      provider: "deepinfra", disableProviderFallback: true, timeoutMs: 1_000,
    });
    assertEquals(call, 1);
    assertEquals(capturedProvider, { only: ["deepinfra"], allow_fallbacks: false, data_collection: "allow" });
    assertEquals(result.httpStatus, 429);
  } finally { globalThis.fetch = originalFetch; }
});


Deno.test("summary provider retries one explicit rate limit on DeepInfra without switching providers", async () => {
  const originalFetch = globalThis.fetch;
  const providers: unknown[] = [];
  let call = 0;
  globalThis.fetch = async (_input, init) => {
    call += 1;
    providers.push(JSON.parse(String(init?.body)).provider);
    if (call === 1) return new Response(JSON.stringify({
      error: { code: "rate_limit", message: "rate limited" },
    }), { status: 429, headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({
      provider: "deepinfra",
      model: "openai/gpt-oss-20b",
      choices: [{ message: { content: '{"summary":"這是一段長度足夠的測試摘要，用於確認核准供應商限流後可以在同一供應商重試。","affinity_correction":0}' } }],
      usage: { prompt_tokens: 12, completion_tokens: 15, total_tokens: 27 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await requestOpenRouterChatCompletion({
      messages: [{ role: "user", content: "summarize" }],
      apiKey: "test-key", model: "openai/gpt-oss-20b",
      provider: "deepinfra", disableProviderFallback: true,
      retrySameProviderOnRateLimit: true, timeoutMs: 1_000,
    });
    assertEquals(call, 2);
    assertEquals(providers, [
      { only: ["deepinfra"], allow_fallbacks: false, data_collection: "allow" },
      { only: ["deepinfra"], allow_fallbacks: false, data_collection: "allow" },
    ]);
    assertEquals(result.httpStatus, 200);
    assertEquals(result.provider, "deepinfra");
  } finally { globalThis.fetch = originalFetch; }
});


Deno.test("strict JSON Schema is passed in the same provider request without adding an output token cap", async () => {
  const originalFetch = globalThis.fetch;
  let callCount = 0;
  let capturedBody: Record<string, unknown> = {};
  const responseFormat = {
    type: "json_schema" as const,
    json_schema: {
      name: "poyozz_test",
      strict: true as const,
      schema: {
        type: "object",
        properties: { reply: { type: "string" } },
        required: ["reply"],
        additionalProperties: false,
      },
    },
  };
  globalThis.fetch = async (_input, init) => {
    callCount += 1;
    capturedBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({
      provider: "deepinfra",
      model: "deepseek/deepseek-v4-flash-20260423",
      choices: [{ message: { content: '{"reply":"one call"}' }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await requestOpenRouterChatCompletion({
      messages: [{ role: "user", content: "test schema" }],
      apiKey: "test-key",
      responseFormat,
      timeoutMs: 1_000,
    });
    assertEquals(callCount, 1);
    assertEquals(capturedBody.response_format, responseFormat);
    assertEquals(capturedBody.provider, {
      ...buildOpenRouterProviderOptions(),
      require_parameters: true,
    });
    assertEquals("max_tokens" in capturedBody, false);
    assertEquals(result.result, { kind: "generated", text: '{"reply":"one call"}' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});


Deno.test("response-body timeout writes pending cost and raw prompt records", async () => {
  const originalFetch = globalThis.fetch;
  const ledgerRows: Record<string, unknown>[] = [];
  const rawRows: Record<string, unknown>[] = [];
  const telemetryAdmin = {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        (table === "ai_generation_cost_ledger" ? ledgerRows : rawRows).push(row);
        return { error: null };
      },
    }),
  };
  globalThis.fetch = async (_input, init) => {
    const signal = init?.signal as AbortSignal;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        signal.addEventListener("abort", () => {
          controller.error(new DOMException("request aborted while reading body", "AbortError"));
        }, { once: true });
      },
    });
    return new Response(body, {
      status: 200,
      headers: { "Content-Type": "application/json", "x-request-id": "headers-arrived-body-stalled" },
    });
  };

  try {
    let thrown: unknown = null;
    try {
      await requestOpenRouterChatCompletion({
        messages: [{ role: "user", content: "body timeout diagnostic test" }],
        apiKey: "test-key",
        timeoutMs: 15,
        telemetryAdmin,
        telemetryUserId: "test-user",
        telemetryFeatureType: "test_chat",
      });
    } catch (error) {
      thrown = error;
    }
    assertEquals(thrown instanceof Error, true, "body read timeout must propagate to caller for refund handling");
    assertEquals(ledgerRows.length, 1, "body timeout must still create one cost ledger row");
    assertEquals(rawRows.length, 1, "body timeout must still create one raw record");
    assertEquals(ledgerRows[0].status, "timeout");
    assertEquals(ledgerRows[0].billing_status, "pending");
    assertEquals(ledgerRows[0].error_code, "provider_response_body_timeout");
    assertEquals((ledgerRows[0].metadata as Record<string, unknown>).response_received, true);
    assertEquals(rawRows[0].status, "timeout");
    assertEquals(rawRows[0].error_code, "provider_response_body_timeout");
    assertEquals(rawRows[0].request_prompt, "USER:\\nbody timeout diagnostic test");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
