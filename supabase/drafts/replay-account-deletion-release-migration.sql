-- Apply the current-state account-preservation and 30-day retention migration to the synthetic
-- current-state schema, run its effective ACL/behavior acceptance, then rollback.
-- This is disposable PostgreSQL only; never run against hosted Supabase.
\set ON_ERROR_STOP on
BEGIN;

-- Seed legacy rows before the migration installs first-publication origin triggers.
\i supabase/drafts/seed-character-deletion-legacy-fixtures.sql

\echo 'Applying PR #200 prerequisite migration: privilege hardening'
\i supabase/migrations/20261103195621_poyozz_chat_deletion_privilege_hardening.sql

\echo 'Applying PR #200 prerequisite migration: account auth-user existence guard'
\i supabase/migrations/20261212002117_account_is_active_auth_user_existence_guard.sql

\echo 'Applying fenced account-deletion worker lease migration'
\i supabase/migrations/20261212190000_account_deletion_worker_durable_lease.sql

\echo 'Applying account-preservation, character archival and chat-photo retention migration'
\i supabase/migrations/20261212195000_account_deletion_preservation_and_chat_retention.sql
\echo 'Applying durable R2 reference-cleanup queue migration'
\i supabase/migrations/20261212210000_account_deletion_reference_cleanup_queue.sql
\echo 'Applying 30-day AI-generation archive content-retention migration'
\i supabase/migrations/20261215003100_account_deletion_ai_content_retention.sql

-- Disposable-only no-op wrapper for the schedule queue side effect invoked by
-- active save_character_schedules() tests. The real worker queue is outside this
-- deliberately partial fixture; hosted TEST behavior is verified separately.
CREATE OR REPLACE FUNCTION public.enqueue_encounter_schedule_generation_internal(p_character_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT pg_catalog.jsonb_build_object('status', 'fixture_noop');
$function$;

-- Disposable compile-time fixture for the profile queue RPC's %ROWTYPE declaration.
-- The outer transaction rolls this table back. The full queue migration is replayed
-- separately later in the synthetic-schema job.
CREATE TABLE IF NOT EXISTS public.character_profile_organization_jobs (
  character_id uuid PRIMARY KEY REFERENCES public.characters(id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  source_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_generation bigint NOT NULL DEFAULT 0,
  lease_expires_at timestamptz,
  lease_source_hash text,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

\echo 'Applying account-deletion child-table and author RPC write-freeze migration'
\i supabase/migrations/20261212002857_account_deletion_character_child_write_freeze_and_rpc_guards.sql
\echo 'Applying schedule editor delete-order correction'
\i supabase/migrations/20261212004311_fix_replace_character_schedules_from_editor_delete_order.sql
\echo 'Applying account-deletion character Storage write-freeze migration'
\i supabase/migrations/20261212002043_account_deletion_character_storage_write_freeze.sql

\echo 'Verify migration structure, RLS, grants, SECURITY DEFINER and search_path'
\i supabase/drafts/verify-deletion-draft-replay.sql

\echo 'Verify effective lease table/RPC privileges'
\i supabase/drafts/test-account-deletion-worker-lease-security.sql
\echo 'Verify R2 reference-cleanup queue retry, reclaim, completion and quarantine lifecycle'
\i supabase/drafts/test-account-deletion-reference-cleanup-lifecycle.sql
\echo 'Verify stale account-deletion worker lease fencing after reclaim and expiry'
\i supabase/drafts/test-account-deletion-worker-lease-fencing.sql

\echo 'Run account-deletion schedule read/write freeze behavior'
\i supabase/drafts/test-account-deletion-character-schedule-write-freeze.sql

\echo 'Run account-deletion character child-table RLS freeze behavior'
\i supabase/drafts/test-account-deletion-character-child-rls-freeze.sql
\echo 'Run account-deletion character Storage write-freeze behavior'
\i supabase/drafts/test-account-deletion-character-storage-write-freeze.sql

\echo 'Run history-aware character deletion behavior against generated migration'
\i supabase/drafts/test-character-deletion-behavior.sql

\echo 'Run account character/chat/media preservation and retention behavior against generated migration'
\i supabase/drafts/test-account-deletion-character-preservation-behavior.sql
\echo 'Run 30-day AI-generation archive content-retention behavior'
\i supabase/drafts/test-account-deletion-ai-content-retention.sql

\echo 'Generated migration behavior and security assertions passed; rolling back all test DDL/data'
ROLLBACK;
