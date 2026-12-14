import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261212210000_account_deletion_reference_cleanup_queue.sql", "utf8");
const fencingMigration = readFileSync("supabase/migrations/20261214234456_account_deletion_reference_cleanup_lease_fencing.sql", "utf8");
const worker = readFileSync("supabase/functions/memory-album-worker/index.ts", "utf8");

assert.match(migration, /BEFORE DELETE ON auth\.users/, "cleanup paths must be captured before Auth FK cascades");
assert.match(migration, /account_deletion_reference_cleanup_jobs[\s\S]*?owner_id uuid NOT NULL,[\s\S]*?object_path text NOT NULL/, "durable queue must not FK to Auth users");
assert.match(migration, /j\.user_reference_path ~ \([\s\S]*?OLD\.id::text \|\| '\/tmp\//, "only owner-scoped tmp keys may be queued");
assert.match(migration, /'manual_review'/, "unrecognized non-URL paths must be quarantined");
assert.match(migration, /j\.user_reference_path !~\* '\^https\?\:\/\//, "external HTTPS references must never enter R2 deletion");
assert.match(migration, /FOR UPDATE SKIP LOCKED/, "cleanup claims must be concurrency safe");
assert.match(fencingMigration, /lease_token uuid/, "each cleanup lease must have an unguessable token");
assert.match(fencingMigration, /lease_generation bigint/, "each cleanup lease must have a monotonic generation");
assert.match(fencingMigration, /lease_generation=j\.lease_generation\+1/, "reclaim must advance the fencing generation");
assert.match(fencingMigration, /lease_token=pg_catalog\.gen_random_uuid\(\)/, "each claim must rotate the lease token");
assert.match(fencingMigration, /p_lease_token uuid,p_lease_generation bigint/, "completion and failure RPCs must require lease credentials");
assert.match(fencingMigration, /lease_until>pg_catalog\.clock_timestamp\(\)/, "expired workers must not write queue state");
assert.match(migration, /status=CASE WHEN v_attempt >= 8 THEN 'dead_letter' ELSE 'retry' END/, "cleanup failures must retry then dead-letter");
assert.match(migration, /attempt_count >= 8/, "expired final leases must be dead-lettered");

assert.match(worker, /claim_account_deletion_reference_cleanup_jobs/, "memory album worker must drain durable cleanup queue");
assert.match(worker, /new RegExp\("\^" \+ ownerId \+ "\/tmp\//, "worker must independently validate owner-scoped R2 key");
assert.match(worker, /path\.length <= 1024/, "worker must enforce the queue object-path length bound");
assert.match(worker, /await deleteR2Object\(path\)/, "only validated R2 object paths are deleted");
assert.match(worker, /complete_account_deletion_reference_cleanup_job/, "successful deletion must be acknowledged");
assert.match(worker, /p_lease_token: leaseToken, p_lease_generation: leaseGeneration/, "worker acknowledgements must carry fencing credentials");
assert.match(worker, /reference_cleanup_failure_report_not_confirmed/, "worker must detect a rejected stale failure report");
assert.match(worker, /account_deletion_reference_cleanup_fencing_not_ready/, "pre-migration worker rollout must fail closed without aborting unrelated work");
assert.match(worker, /console\.warn\("account_deletion_reference_cleanup_fencing_not_ready"\)[\s\S]*?return;/, "unfenced legacy claims must be left for fenced reclaim");
assert.match(worker, /fail_account_deletion_reference_cleanup_job/, "failed deletion must be retryable");
assert.match(worker, /await cleanupAccountDeletionReferenceJobs\(admin\)/, "cleanup queue must run before generation-job claim");

console.log("Account deletion R2 reference cleanup static invariants: passed");
