-- Compile and verify the owner-scoped serialization guard in the disposable schema.
-- All DDL is rolled back; no Auth or billing fixture rows are created.
BEGIN;
\i supabase/migrations/20261202100000_memory_photo_generation_billing.sql
\i supabase/migrations/20261208083536_image_generation_vouchers.sql
\i supabase/migrations/20261202120000_memory_photo_async_jobs.sql
\i supabase/migrations/20261212203000_account_deletion_memory_photo_generation_lock.sql

DO $test$
DECLARE
  v_trigger_count integer;
  v_request_definition text;
  v_guard_definition text;
BEGIN
  SELECT count(*)::integer INTO v_trigger_count
  FROM pg_catalog.pg_trigger AS t
  WHERE t.tgrelid = 'public.memory_photo_generation_charges'::regclass
    AND t.tgname = 'memory_photo_generation_deletion_lock'
    AND NOT t.tgisinternal;

  IF v_trigger_count <> 1 THEN
    RAISE EXCEPTION 'memory_photo_generation_deletion_lock_trigger_missing';
  END IF;

  SELECT pg_catalog.pg_get_functiondef('public.request_account_deletion()'::regprocedure)
    INTO v_request_definition;
  SELECT pg_catalog.pg_get_functiondef(
    'private.guard_memory_photo_generation_against_account_deletion()'::regprocedure
  ) INTO v_guard_definition;

  IF position('poyozz:account-deletion:' IN v_request_definition) = 0
     OR position('poyozz:account-deletion:' IN v_guard_definition) = 0
     OR position('pg_advisory_xact_lock' IN v_request_definition) = 0
     OR position('pg_advisory_xact_lock' IN v_guard_definition) = 0
     OR position('account_deletion_pending' IN v_guard_definition) = 0 THEN
    RAISE EXCEPTION 'account_deletion_generation_lock_contract_mismatch';
  END IF;
END;
$test$;
ROLLBACK;
