import { createClient } from "npm:@supabase/supabase-js@2";
import { processAccountDeletionWorkItems } from "../supabase/functions/_shared/account-deletion-worker.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const apiUrl = Deno.env.get("API_URL");
const anonKey = Deno.env.get("ANON_KEY");
const serviceRoleKey = Deno.env.get("SERVICE_ROLE_KEY");
assert(apiUrl && anonKey && serviceRoleKey, "Local Supabase API_URL, ANON_KEY and SERVICE_ROLE_KEY are required");

const admin = createClient(apiUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const browser = createClient(apiUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

let userId: string | null = null;
try {
  const email = `account-deletion-worker-${crypto.randomUUID()}@poyozz.invalid`;
  const password = `Poyozz-${crypto.randomUUID()}-Aa9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  userId = created.data.user.id;

  // Some disposable schema snapshots omit the Auth profile-creation trigger.
  // Ensure the synthetic user has the profile required by character archival.
  const existingProfile = await admin.from("profiles").select("id").eq("id", userId).maybeSingle();
  if (existingProfile.error) throw existingProfile.error;
  if (!existingProfile.data) {
    const profile = await admin.from("profiles").insert({
      id: userId,
      handle: "delete_e2e_" + userId.replaceAll("-", "").slice(0, 16),
      nickname: "Deletion E2E",
      persona_presets: [],
    });
    if (profile.error) throw profile.error;
  }

  const signedIn = await browser.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  assert(signedIn.data.user?.id === userId, "Local Auth sign-in returned a different synthetic user");

  const requested = await browser.rpc("request_account_deletion");
  if (requested.error) throw requested.error;
  assert(Array.isArray(requested.data) && requested.data.length === 1, "Synthetic deletion request was not created");

  // The disposable local CI database installs a narrowly scoped BEFORE INSERT
  // fixture for this synthetic email namespace. The test client remains read-only
  // against account_deletion_requests, matching the production service_role ACL.
  const accelerated = await admin.from("account_deletion_requests")
    .select("user_id,requested_at,scheduled_for")
    .eq("user_id", userId)
    .maybeSingle();
  if (accelerated.error) throw accelerated.error;
  assert(accelerated.data?.user_id === userId, "Local-only deadline fixture did not create the synthetic deletion request");
  assert(
    Date.parse(accelerated.data.scheduled_for) <= Date.now() &&
    Date.parse(accelerated.data.scheduled_for) > Date.parse(accelerated.data.requested_at),
    "Local-only fixture must make the synthetic request due while preserving the retention-window invariant",
  );
  assert(
    Date.parse(accelerated.data.requested_at) <= Date.now() - 30 * 24 * 60 * 60 * 1000,
    "Local-only fixture must age the synthetic request beyond the AI content retention period",
  );
  console.log("local-only accelerated deletion timestamps:", JSON.stringify(accelerated.data));

  const claimed = await admin.rpc("claim_account_deletion_work_items", { p_limit: 1 });
  if (claimed.error) throw claimed.error;
  assert(Array.isArray(claimed.data) && claimed.data.length === 1, "Worker did not claim exactly one due synthetic account");
  const item = claimed.data[0] as {
    target_user_id: string;
    batch_id: string | null;
    scheduled_for: string;
    work_status: string;
    lease_token: string;
    lease_generation: number;
    lease_expires_at: string;
  };
  assert(item.target_user_id === userId, "Worker claimed a different account");
  assert(item.lease_token && Number.isSafeInteger(item.lease_generation), "Worker claim omitted fencing credentials");

  const summary = await processAccountDeletionWorkItems([item], {
    prepare: async (id, token, generation) => {
      const requestSnapshot = await admin.from("account_deletion_requests")
        .select("user_id,requested_at,scheduled_for").eq("user_id", id).maybeSingle();
      if (requestSnapshot.error) console.error("request snapshot failed:", requestSnapshot.error);
      else console.log("request timestamps immediately before prepare:", JSON.stringify(requestSnapshot.data));
      const result = await admin.rpc("prepare_account_deletion_leased", {
        p_user_id: id, p_lease_token: token, p_lease_generation: generation,
      });
      if (result.error) console.error("prepare_account_deletion_leased failed:", result.error);
      else console.log("prepare_account_deletion_leased result:", JSON.stringify(result.data));
      return { data: result.data, error: result.error };
    },
    renew: async (id, token, generation) => {
      const result = await admin.rpc("renew_account_deletion_lease", {
        p_user_id: id, p_lease_token: token, p_lease_generation: generation,
      });
      if (result.error || result.data !== true) console.error("renew_account_deletion_lease rejected:", result.error || result.data);
      return { data: result.data, error: result.error };
    },
    deleteAuthUser: async (id) => {
      const result = await admin.auth.admin.deleteUser(id);
      if (result.error) console.error("Auth Admin deleteUser failed:", result.error);
      return { error: result.error };
    },
    isAuthUserAbsent: async (id) => {
      const result = await admin.auth.admin.getUserById(id);
      if (!result.error) return result.data.user === null;
      const status = "status" in result.error ? (result.error as { status?: unknown }).status : undefined;
      const code = "code" in result.error ? (result.error as { code?: unknown }).code : undefined;
      if (status === 404 || code === "user_not_found") return true;
      throw result.error;
    },
    finalize: async (id, batchId, token, generation) => {
      const result = await admin.rpc("finalize_account_deletion_leased", {
        p_user_id: id, p_batch_id: batchId, p_lease_token: token, p_lease_generation: generation,
      });
      if (result.error || result.data !== true) console.error("finalize_account_deletion_leased rejected:", result.error || result.data);
      return { data: result.data, error: result.error };
    },
    markFailure: async (id, batchId, token, generation, code) => {
      console.error("account deletion worker failure code:", code);
      const result = await admin.rpc("record_account_deletion_failure_leased", {
        p_user_id: id, p_batch_id: batchId, p_lease_token: token,
        p_lease_generation: generation, p_error_code: code,
      });
      if (result.error || result.data !== true) console.error("record_account_deletion_failure_leased rejected:", result.error || result.data);
      return { data: result.data, error: result.error };
    },
  });

  console.log("account deletion worker summary:", JSON.stringify(summary));
  assert(summary.claimed === 1 && summary.completed === 1 && summary.failed === 0 &&
    summary.failureReportFailed === 0, "Local account-deletion worker did not complete successfully: " + JSON.stringify(summary));

  const authLookup = await admin.auth.admin.getUserById(userId);
  assert(authLookup.error !== null, "Auth user still exists after successful worker completion");

  const staleJwtStatus = await browser.rpc("account_is_active");
  if (staleJwtStatus.error) throw staleJwtStatus.error;
  assert(staleJwtStatus.data === false, "A pre-deletion JWT must fail account_is_active after Auth deletion");

  const request = await admin.from("account_deletion_requests")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (request.error) throw request.error;
  assert(request.data === null, "Auth cascade did not remove the pending deletion request");

  console.log("Local Auth account-deletion worker E2E: claim, archive/prepare, fenced renew, Auth delete, stale-JWT rejection and finalize passed.");
  console.log("ACCOUNT_DELETION_WORKER_E2E_USER_ID=" + userId);
} finally {
  if (userId) {
    const lookup = await admin.auth.admin.getUserById(userId);
    if (lookup.data.user) {
      const deleted = await admin.auth.admin.deleteUser(userId);
      if (deleted.error) throw deleted.error;
    }
  }
}
