import { assertEquals } from "jsr:@std/assert";
import {
  AI_GENERATION_RETENTION_BATCH_SIZE,
  runAiGenerationRetention,
} from "./ai-generation-retention-worker.ts";

Deno.test("runs only one bounded AI archive retention RPC", async () => {
  const calls: number[] = [];
  const result = await runAiGenerationRetention(async (limit) => {
    calls.push(limit);
    return { data: 7, error: null };
  });

  assertEquals(calls, [AI_GENERATION_RETENTION_BATCH_SIZE]);
  assertEquals(result, { ok: true, redacted: 7 });
});

Deno.test("does not report success when the retention RPC returns an error", async () => {
  const result = await runAiGenerationRetention(async () => ({
    data: null,
    error: { code: "42501" },
  }));
  assertEquals(result, { ok: false, code: "42501" });
});

Deno.test("fails closed when the RPC throws", async () => {
  const result = await runAiGenerationRetention(async () => {
    throw new Error("database_unavailable");
  });
  assertEquals(result, { ok: false, code: "Error" });
});

Deno.test("rejects invalid or out-of-range redaction counts", async () => {
  for (const data of [-1, 501, 1.5, "not-a-number"]) {
    const result = await runAiGenerationRetention(async () => ({
      data,
      error: null,
    }));
    assertEquals(result, {
      ok: false,
      code: "invalid_ai_archive_redaction_count",
    });
  }
});
