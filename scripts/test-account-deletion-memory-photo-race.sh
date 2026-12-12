#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

user="10000000-0000-4000-8000-000000000031"
chat="50000000-0000-4000-8000-000000000037"
character="20000000-0000-4000-8000-000000000030"
request_delete_wins="60000000-0000-4000-8000-000000000037"
request_generation_wins="60000000-0000-4000-8000-000000000038"

wait_for_activity() {
  local app="$1" fragment="$2"
  for _ in $(seq 1 60); do
    if [[ "$(psql "$DATABASE_URL" -Atqc "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name='$app' AND state='active' AND query LIKE '%$fragment%')")" == "t" ]]; then return 0; fi
    sleep 0.1
  done
  echo "ERROR: timed out waiting for $app to reach $fragment"; return 1
}
wait_for_lock() {
  local app="$1"
  for _ in $(seq 1 60); do
    if [[ "$(psql "$DATABASE_URL" -Atqc "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name='$app' AND state='active' AND wait_event_type='Lock')")" == "t" ]]; then return 0; fi
    sleep 0.1
  done
  echo "ERROR: timed out waiting for $app to wait on advisory/row lock"; return 1
}

# Case A: deletion request owns the shared lock first. Generation's initial
# pending-request SELECT cannot see the uncommitted row; the charge INSERT
# trigger must block, then re-check after the deletion request commits.
cat > "$tmpdir/delete-first.sql" <<SQL
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','$user',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claims','{"sub":"$user","role":"authenticated"}',true);
SELECT * FROM public.request_account_deletion();
SELECT pg_sleep(2);
COMMIT;
SQL
cat > "$tmpdir/generate-after-delete.sql" <<SQL
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.sub','$user',true);
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"sub":"$user","role":"service_role"}',true);
SELECT public.enqueue_memory_photo_generation(
  '$user','$request_delete_wins','single','$chat',
  ARRAY['$character']::uuid[],'',NULL
);
COMMIT;
SQL
PGAPPNAME=memory-photo-delete-wins psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$tmpdir/delete-first.sql" >"$tmpdir/delete-first.log" 2>&1 &
delete_pid=$!
wait_for_activity "memory-photo-delete-wins" "pg_sleep(2)"
PGAPPNAME=memory-photo-gen-after-delete psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$tmpdir/generate-after-delete.sql" >"$tmpdir/gen-after-delete.log" 2>&1 &
generation_pid=$!
wait_for_lock "memory-photo-gen-after-delete"
wait "$delete_pid"
if wait "$generation_pid"; then
  echo "ERROR: memory-photo generation succeeded after deletion request won the shared lock"
  exit 1
fi
if ! grep -q "account_deletion_pending" "$tmpdir/gen-after-delete.log"; then
  echo "ERROR: generation was rejected for an unexpected reason"
  cat "$tmpdir/gen-after-delete.log"
  exit 1
fi
charged="$(psql "$DATABASE_URL" -Atqc "SELECT EXISTS(SELECT 1 FROM public.memory_photo_generation_charges WHERE request_id='$request_delete_wins')")"
jobbed="$(psql "$DATABASE_URL" -Atqc "SELECT EXISTS(SELECT 1 FROM public.memory_photo_generation_jobs WHERE request_id='$request_delete_wins')")"
balance="$(psql "$DATABASE_URL" -Atqc "SELECT diamonds FROM public.wallet_accounts WHERE user_id='$user'")"
[[ "$charged" == "f" && "$jobbed" == "f" && "$balance" == "100" ]] || {
  echo "ERROR: rejected generation left a charge/job or changed wallet balance"; exit 1;
}
echo "ok: deletion-request-first race blocks photo charge and job before wallet mutation"

# Remove only this synthetic request so the second independent race can run.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "DELETE FROM public.account_deletion_requests WHERE user_id='$user'" >/dev/null

# Case B: generation owns the same lock first and holds its enqueue transaction
# open. Deletion must wait, then commit only after the charge and job are durable.
cat > "$tmpdir/generate-first.sql" <<SQL
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.sub','$user',true);
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"sub":"$user","role":"service_role"}',true);
SELECT public.enqueue_memory_photo_generation(
  '$user','$request_generation_wins','single','$chat',
  ARRAY['$character']::uuid[],'',NULL
);
SELECT pg_sleep(2);
COMMIT;
SQL
cat > "$tmpdir/delete-after-generation.sql" <<SQL
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','$user',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claims','{"sub":"$user","role":"authenticated"}',true);
SELECT * FROM public.request_account_deletion();
COMMIT;
SQL
PGAPPNAME=memory-photo-generation-wins psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$tmpdir/generate-first.sql" >"$tmpdir/generate-first.log" 2>&1 &
generation_first_pid=$!
wait_for_activity "memory-photo-generation-wins" "pg_sleep(2)"
PGAPPNAME=memory-photo-delete-after-generation psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$tmpdir/delete-after-generation.sql" >"$tmpdir/delete-after-generation.log" 2>&1 &
delete_after_pid=$!
wait_for_lock "memory-photo-delete-after-generation"
wait "$generation_first_pid"
wait "$delete_after_pid"
charge_exists="$(psql "$DATABASE_URL" -Atqc "SELECT EXISTS(SELECT 1 FROM public.memory_photo_generation_charges WHERE request_id='$request_generation_wins' AND status='charged')")"
job_exists="$(psql "$DATABASE_URL" -Atqc "SELECT EXISTS(SELECT 1 FROM public.memory_photo_generation_jobs WHERE request_id='$request_generation_wins' AND status='queued')")"
request_exists="$(psql "$DATABASE_URL" -Atqc "SELECT EXISTS(SELECT 1 FROM public.account_deletion_requests WHERE user_id='$user')")"
balance="$(psql "$DATABASE_URL" -Atqc "SELECT diamonds FROM public.wallet_accounts WHERE user_id='$user'")"
[[ "$charge_exists" == "t" && "$job_exists" == "t" && "$request_exists" == "t" && "$balance" == "80" ]] || {
  echo "ERROR: generation-first race did not commit charge/job before deletion request"; exit 1;
}
echo "ok: generation-first race commits complete charge/job before deletion request"

# Roll back all synthetic business state created by this test, not the fixture user.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "
DELETE FROM public.account_deletion_requests WHERE user_id='$user';
DELETE FROM public.memory_photo_generation_jobs WHERE request_id IN ('$request_delete_wins','$request_generation_wins');
DELETE FROM public.memory_photo_generation_charges WHERE request_id IN ('$request_delete_wins','$request_generation_wins');
DELETE FROM public.wallet_transactions WHERE reference_id IN ('$request_delete_wins','$request_generation_wins');
UPDATE public.wallet_accounts SET diamonds=100 WHERE user_id='$user';
" >/dev/null
echo "Memory photo/account deletion concurrency tests: 2 passed, 0 failed"
