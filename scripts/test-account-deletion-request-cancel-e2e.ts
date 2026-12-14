import { createClient } from "npm:@supabase/supabase-js@2";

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

type SyntheticAccount = {
  id: string;
  browser: ReturnType<typeof createClient>;
};

async function createSyntheticAccount(label: string): Promise<SyntheticAccount> {
  const email = `account-deletion-${label}-${crypto.randomUUID()}@poyozz.invalid`;
  const password = `Poyozz-${crypto.randomUUID()}-Aa9!`;
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (created.error) throw created.error;

  const browser = createClient(apiUrl!, anonKey!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await browser.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  assert(signedIn.data.user?.id === created.data.user.id, "Local Auth sign-in returned a different synthetic user");
  return { id: created.data.user.id, browser };
}

async function accountIsActive(browser: SyntheticAccount["browser"]): Promise<boolean> {
  const result = await browser.rpc("account_is_active");
  if (result.error) throw result.error;
  return result.data === true;
}

const createdIds: string[] = [];
try {
  const owner = await createSyntheticAccount("owner");
  createdIds.push(owner.id);
  const other = await createSyntheticAccount("other");
  createdIds.push(other.id);

  assert(await accountIsActive(owner.browser), "Owner must be active before requesting deletion");
  assert(await accountIsActive(other.browser), "Other account must be active before owner deletion request");

  const firstRequest = await owner.browser.rpc("request_account_deletion");
  if (firstRequest.error) throw firstRequest.error;
  assert(Array.isArray(firstRequest.data) && firstRequest.data.length === 1, "Deletion request must return exactly one schedule row");
  const firstSchedule = firstRequest.data[0] as { requested_at: string; scheduled_for: string };
  assert(firstSchedule.requested_at && firstSchedule.scheduled_for, "Deletion request must return both timestamps");

  assert(!(await accountIsActive(owner.browser)), "Pending deletion must immediately make the owner account inactive");
  assert(await accountIsActive(other.browser), "A different account must remain active while owner deletion is pending");

  const duplicateRequest = await owner.browser.rpc("request_account_deletion");
  if (duplicateRequest.error) throw duplicateRequest.error;
  assert(Array.isArray(duplicateRequest.data) && duplicateRequest.data.length === 1, "Repeated request must return the existing schedule");
  const duplicateSchedule = duplicateRequest.data[0] as { requested_at: string; scheduled_for: string };
  assert(
    duplicateSchedule.requested_at === firstSchedule.requested_at &&
      duplicateSchedule.scheduled_for === firstSchedule.scheduled_for,
    "Repeated request must not reset or extend the deletion deadline",
  );

  const crossAccountCancel = await other.browser.rpc("cancel_account_deletion");
  assert(crossAccountCancel.error !== null, "A different account must not cancel the owner's deletion request");
  assert(!(await accountIsActive(owner.browser)), "Cross-account cancellation attempt must leave the owner's request pending");
  assert(await accountIsActive(other.browser), "Cross-account cancellation attempt must not affect the caller's account");

  const cancelled = await owner.browser.rpc("cancel_account_deletion");
  if (cancelled.error) throw cancelled.error;
  assert(await accountIsActive(owner.browser), "Successful cancellation must restore the owner's active state");
  assert(await accountIsActive(other.browser), "Cancellation must not change another account's active state");

  console.log("Local Auth account-deletion request/idempotency/cross-account isolation/cancellation E2E: passed.");
} finally {
  // These are synthetic users created by this isolated local-only test. Any
  // pending request is cancelled by Auth cascade if an earlier assertion fails.
  for (const userId of createdIds) {
    const lookup = await admin.auth.admin.getUserById(userId);
    if (lookup.data.user) {
      const deleted = await admin.auth.admin.deleteUser(userId);
      if (deleted.error) throw deleted.error;
    }
  }
}
