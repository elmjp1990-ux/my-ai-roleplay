import { createAuthAdminTimeoutFetch } from "./account-deletion-auth-fetch.ts";
import { assertEquals } from "jsr:@std/assert";
import {
  processAccountDeletionWorkItems,
  type AccountDeletionWorkerDeps,
  type AccountDeletionWorkItem,
} from "./account-deletion-worker.ts";

const item: AccountDeletionWorkItem = {
  target_user_id: "user-1",
  batch_id: null,
  scheduled_for: "2026-12-01T00:00:00Z",
  work_status: "due",
  lease_token: "lease-token-1",
  lease_generation: 1,
  lease_expires_at: "2026-12-01T00:10:00Z",
};

function successfulDeps(calls: unknown[][] = []): AccountDeletionWorkerDeps {
  return {
    prepare: async (id, token, generation) => {
      calls.push(["prepare", id, token, generation]);
      return {
        data: [{ batch_id: "batch-1", target_user_id: id, batch_status: "deleting" }],
        error: null,
      };
    },
    renew: async (id, token, generation) => {
      calls.push(["renew", id, token, generation]);
      return { data: true, error: null };
    },
    deleteAuthUser: async (id) => {
      calls.push(["deleteAuthUser", id]);
      return { error: null };
    },
    isAuthUserAbsent: async (id) => {
      calls.push(["isAuthUserAbsent", id]);
      return false;
    },
    finalize: async (id, batchId, token, generation) => {
      calls.push(["finalize", id, batchId, token, generation]);
      return { data: true, error: null };
    },
    markFailure: async (id, batchId, token, generation, code) => {
      calls.push(["markFailure", id, batchId, token, generation, code]);
      return { data: true, error: null };
    },
  };
}

Deno.test("runs fenced prepare, renew, Auth deletion, renew, and fenced finalize in order", async () => {
  const calls: unknown[][] = [];
  const summary = await processAccountDeletionWorkItems([item], successfulDeps(calls));
  assertEquals(summary, { claimed: 1, completed: 1, failed: 0, skipped: 0, failureReportFailed: 0 });
  assertEquals(calls, [
    ["prepare", "user-1", "lease-token-1", 1],
    ["renew", "user-1", "lease-token-1", 1],
    ["isAuthUserAbsent", "user-1"],
    ["renew", "user-1", "lease-token-1", 1],
    ["deleteAuthUser", "user-1"],
    ["renew", "user-1", "lease-token-1", 1],
    ["finalize", "user-1", "batch-1", "lease-token-1", 1],
  ]);
});

Deno.test("fails closed when fenced prepare fails before a batch exists", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.prepare = async () => ({ data: null, error: new Error("archive_mismatch") });
  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.failed, 1);
  assertEquals(calls, [
    ["markFailure", "user-1", null, "lease-token-1", 1, "Error"],
  ]);
});

Deno.test("does not call Auth when lease renewal fails after prepare", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.renew = async (id, token, generation) => {
    calls.push(["renew", id, token, generation]);
    return { data: false, error: null };
  };
  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.failed, 1);
  assertEquals(calls.some(([name]) => name === "deleteAuthUser"), false);
  assertEquals(calls.at(-1), [
    "markFailure", "user-1", "batch-1", "lease-token-1", 1, "Error",
  ]);
});

Deno.test("does not finalize when Auth deletion fails and user still exists", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.deleteAuthUser = async () => ({ error: { code: "auth_delete_failed" } });
  deps.isAuthUserAbsent = async () => false;
  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.completed, 0);
  assertEquals(summary.failed, 1);
  assertEquals(calls.at(-1), [
    "markFailure", "user-1", "batch-1", "lease-token-1", 1, "auth_delete_failed",
  ]);
  assertEquals(calls.some(([name]) => name === "finalize"), false);
});

Deno.test("finalizes idempotently when Auth user was already deleted", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.isAuthUserAbsent = async (id) => {
    calls.push(["isAuthUserAbsent", id]);
    return true;
  };
  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary, { claimed: 1, completed: 1, failed: 0, skipped: 0, failureReportFailed: 0 });
  assertEquals(calls.some(([name]) => name === "deleteAuthUser"), false);
  assertEquals(calls.some(([name]) => name === "finalize"), true);
});

Deno.test("does not delete Auth user when the Auth lookup is unavailable", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.isAuthUserAbsent = async () => {
    calls.push(["isAuthUserAbsent"]);
    throw new Error("auth_lookup_unavailable");
  };
  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.failed, 1);
  assertEquals(calls.some(([name]) => name === "deleteAuthUser"), false);
  assertEquals(calls.some(([name]) => name === "finalize"), false);
});

Deno.test("renews the lease before idempotently finalizing an already-completed batch", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.prepare = async (id, token, generation) => {
    calls.push(["prepare", id, token, generation]);
    return {
      data: [{ batch_id: "batch-1", target_user_id: id, batch_status: "completed" }],
      error: null,
    };
  };
  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.completed, 1);
  assertEquals(calls, [
    ["prepare", "user-1", "lease-token-1", 1],
    ["renew", "user-1", "lease-token-1", 1],
    ["finalize", "user-1", "batch-1", "lease-token-1", 1],
  ]);
});

Deno.test("does not report success when fenced finalize returns false", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.finalize = async () => ({ data: false, error: null });
  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.completed, 0);
  assertEquals(summary.failed, 1);
  assertEquals(calls.at(-1), [
    "markFailure", "user-1", "batch-1", "lease-token-1", 1, "Error",
  ]);
});

Deno.test("recovers a deleting batch after request row cascade and Auth deletion", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.prepare = async (id, token, generation) => {
    calls.push(["prepareRecovery", id, token, generation]);
    return {
      data: [{ batch_id: "batch-1", target_user_id: id, batch_status: "deleting" }],
      error: null,
    };
  };
  deps.isAuthUserAbsent = async (id) => {
    calls.push(["isAuthUserAbsent", id]);
    return true;
  };
  const interrupted = { ...item, batch_id: "batch-1", work_status: "deleting" };
  const summary = await processAccountDeletionWorkItems([interrupted], deps);
  assertEquals(summary.completed, 1);
  assertEquals(calls.some(([name]) => name === "deleteAuthUser"), false);
  assertEquals(calls.at(-1), [
    "finalize", "user-1", "batch-1", "lease-token-1", 1,
  ]);
});

Deno.test("passes the exact fencing generation through every database operation", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  const generationTwo = { ...item, lease_token: "reclaimed-token", lease_generation: 2 };
  await processAccountDeletionWorkItems([generationTwo], deps);
  const dbCalls = calls.filter(([name]) =>
    name === "prepare" || name === "renew" || name === "finalize"
  );
  assertEquals(dbCalls.every((call) =>
    call.includes("reclaimed-token") && call.includes(2)
  ), true);
});

Deno.test("continues processing later items when failure reporting throws", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.prepare = async () => ({ data: null, error: new Error("prepare_unavailable") });
  deps.markFailure = async (id, batchId, token, generation, code) => {
    calls.push(["markFailure", id, batchId, token, generation, code]);
    throw new Error("failure_rpc_unavailable");
  };
  const second = { ...item, target_user_id: "user-2", lease_token: "lease-token-2" };
  const summary = await processAccountDeletionWorkItems([item, second], deps);
  assertEquals(summary, { claimed: 2, completed: 0, failed: 2, skipped: 0, failureReportFailed: 2 });
  assertEquals(calls.filter(([name]) => name === "prepare").length, 0);
});

Deno.test("counts resolved RPC errors from fenced failure reporting", async () => {
  const deps = successfulDeps();
  deps.prepare = async () => ({ data: null, error: new Error("prepare_unavailable") });
  deps.markFailure = async () => ({
    data: null,
    error: { code: "failure_rpc_unavailable" },
  });
  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.failed, 1);
  assertEquals(summary.failureReportFailed, 1);
});


Deno.test("aborts an Auth Admin request at the configured timeout", async () => {
  const observedSignals: AbortSignal[] = [];
  const boundedFetch = createAuthAdminTimeoutFetch(async (_input, init) => {
    if (init?.signal) observedSignals.push(init.signal);
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(init?.signal?.reason ?? new Error("aborted"));
      }, { once: true });
    });
  }, 10);

  let rejected = false;
  try {
    await boundedFetch("https://project.supabase.co/auth/v1/admin/users/user-1", {
      method: "DELETE",
    });
  } catch {
    rejected = true;
  }
  assertEquals(rejected, true);
  assertEquals(observedSignals.length, 1);
  assertEquals(observedSignals[0].aborted, true);
});

Deno.test("does not apply Auth Admin timeout to PostgREST or unrelated requests", async () => {
  const receivedSignals: AbortSignal[] = [];
  const boundedFetch = createAuthAdminTimeoutFetch(async (_input, init) => {
    if (init?.signal) receivedSignals.push(init.signal);
    return new Response("ok", { status: 200 });
  }, 10);

  const response = await boundedFetch("https://project.supabase.co/rest/v1/profiles");
  assertEquals(response.status, 200);
  assertEquals(receivedSignals.length, 0);
});

Deno.test("combines an existing request abort signal with the Auth Admin timeout", async () => {
  const controller = new AbortController();
  const receivedSignals: AbortSignal[] = [];
  const boundedFetch = createAuthAdminTimeoutFetch(async (_input, init) => {
    if (init?.signal) receivedSignals.push(init.signal);
    return new Response("ok", { status: 200 });
  }, 60_000);

  await boundedFetch("https://project.supabase.co/auth/v1/admin/users/user-1", {
    signal: controller.signal,
  });
  assertEquals(receivedSignals.length, 1);
  assertEquals(receivedSignals[0] === controller.signal, false);
  controller.abort();
  assertEquals(receivedSignals[0].aborted, true);
});


Deno.test("reconciles an Auth delete error when a follow-up lookup proves the user is already absent", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.deleteAuthUser = async (id) => {
    calls.push(["deleteAuthUser", id]);
    return { error: { code: "auth_admin_timeout" } };
  };
  deps.isAuthUserAbsent = async (id) => {
    calls.push(["isAuthUserAbsentAfterError", id]);
    return true;
  };

  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary, {
    claimed: 1,
    completed: 1,
    failed: 0,
    skipped: 0,
    failureReportFailed: 0,
  });
  assertEquals(calls.some(([name]) => name === "finalize"), true);
  assertEquals(calls.some(([name]) => name === "markFailure"), false);
});

Deno.test("does not finalize when Auth deletion errors and absence cannot be confirmed", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  deps.deleteAuthUser = async () => {
    calls.push(["deleteAuthUser"]);
    return { error: { code: "auth_admin_unavailable" } };
  };
  deps.isAuthUserAbsent = async () => {
    calls.push(["isAuthUserAbsent"]);
    throw new Error("auth_lookup_unavailable");
  };

  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.completed, 0);
  assertEquals(summary.failed, 1);
  assertEquals(calls.some(([name]) => name === "finalize"), false);
  assertEquals(calls.at(-1), [
    "markFailure",
    "user-1",
    "batch-1",
    "lease-token-1",
    1,
    "Error",
  ]);
});

Deno.test("does not finalize after Auth deletion if the lease was reclaimed during the external call", async () => {
  const calls: unknown[][] = [];
  const deps = successfulDeps(calls);
  let renewCount = 0;
  deps.renew = async (id, token, generation) => {
    renewCount += 1;
    calls.push(["renew", id, token, generation, renewCount]);
    return { data: renewCount < 3, error: null };
  };
  deps.markFailure = async (id, batchId, token, generation, code) => {
    calls.push(["markFailure", id, batchId, token, generation, code]);
    return { data: false, error: null };
  };

  const summary = await processAccountDeletionWorkItems([item], deps);
  assertEquals(summary.completed, 0);
  assertEquals(summary.failed, 1);
  assertEquals(summary.failureReportFailed, 1);
  assertEquals(calls.some(([name]) => name === "deleteAuthUser"), true);
  assertEquals(calls.some(([name]) => name === "finalize"), false);
  assertEquals(calls.at(-1)?.[0], "markFailure");
});

Deno.test("rejects malformed lease generations before any database or Auth operation", async () => {
  const calls: unknown[][] = [];
  const summary = await processAccountDeletionWorkItems(
    [{ ...item, lease_generation: 0 }],
    successfulDeps(calls),
  );
  assertEquals(summary.claimed, 1);
  assertEquals(summary.failed, 1);
  assertEquals(summary.skipped, 1);
  assertEquals(calls, []);
});
