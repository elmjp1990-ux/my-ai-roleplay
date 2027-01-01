-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261231185330 admin_automation_center_foundation
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- POYOZZ Admin Automation Center foundation (TEST-first).
-- Definitions remain disabled by default. Execution must be performed by trusted workers only.
-- This migration adds storage and permission vocabulary; it does not activate any automation.

insert into admin_private.permissions(permission_key, description) values
  ('automation.run', '手動執行或重試自動化任務'),
  ('automation.approve', '核准高風險自動化設定與執行')
on conflict (permission_key) do update set description = excluded.description;

-- Explicitly extend existing role allow-lists; super_admin is handled by has_permission().
insert into admin_private.role_permissions(role_key, permission_key)
select 'operations_admin', permission_key
from admin_private.permissions
where permission_key in ('automation.run')
on conflict do nothing;

insert into admin_private.role_permissions(role_key, permission_key)
select 'technical_admin', permission_key
from admin_private.permissions
where permission_key in ('automation.read', 'automation.manage', 'automation.run')
on conflict do nothing;

create table if not exists admin_private.automation_definitions (
  id uuid primary key default gen_random_uuid(),
  automation_key text not null unique,
  display_name text not null,
  description text not null default '',
  handler_key text not null,
  schedule_spec jsonb not null default '{}'::jsonb
    check (jsonb_typeof(schedule_spec) = 'object'),
  timezone text not null default 'Asia/Taipei',
  enabled boolean not null default false,
  paused_reason text,
  config jsonb not null default '{}'::jsonb
    check (jsonb_typeof(config) = 'object'),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint automation_key_format check (automation_key ~ '^[a-z][a-z0-9_.-]{1,95}$'),
  constraint automation_handler_key_nonempty check (length(trim(handler_key)) > 0),
  constraint automation_timezone_nonempty check (length(trim(timezone)) > 0),
  constraint automation_enabled_requires_schedule check (not enabled or schedule_spec <> '{}'::jsonb)
);

create index if not exists automation_definitions_enabled_idx
  on admin_private.automation_definitions(enabled, updated_at desc);

create table if not exists admin_private.automation_runs (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid references admin_private.automation_definitions(id) on delete set null,
  automation_key_snapshot text not null,
  trigger_kind text not null check (trigger_kind in ('schedule', 'manual', 'event', 'retry')),
  status text not null check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'skipped')),
  idempotency_key text not null unique,
  requested_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  attempt_number integer not null default 1 check (attempt_number > 0),
  retry_after timestamptz,
  error_code text,
  error_summary text,
  result_summary jsonb not null default '{}'::jsonb
    check (jsonb_typeof(result_summary) = 'object'),
  created_at timestamptz not null default now(),
  constraint automation_run_finish_after_start check (finished_at is null or started_at is not null),
  constraint automation_run_error_summary_size check (error_summary is null or length(error_summary) <= 2000)
);

create index if not exists automation_runs_recent_idx
  on admin_private.automation_runs(created_at desc);
create index if not exists automation_runs_status_retry_idx
  on admin_private.automation_runs(status, retry_after)
  where status in ('queued', 'failed');
create index if not exists automation_runs_definition_recent_idx
  on admin_private.automation_runs(automation_id, created_at desc);

create table if not exists admin_private.automation_queue (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null references admin_private.automation_definitions(id) on delete restrict,
  automation_key_snapshot text not null,
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object'),
  idempotency_key text not null unique,
  status text not null default 'queued'
    check (status in ('queued', 'claimed', 'completed', 'failed', 'cancelled')),
  available_at timestamptz not null default now(),
  claimed_at timestamptz,
  claimed_by text,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint automation_queue_claim_state check (
    (status = 'claimed' and claimed_at is not null and claimed_by is not null)
    or status <> 'claimed'
  ),
  constraint automation_queue_error_size check (last_error is null or length(last_error) <= 2000)
);

create index if not exists automation_queue_due_idx
  on admin_private.automation_queue(status, available_at, created_at)
  where status = 'queued';

alter table admin_private.automation_definitions enable row level security;
alter table admin_private.automation_definitions force row level security;
alter table admin_private.automation_runs enable row level security;
alter table admin_private.automation_runs force row level security;
alter table admin_private.automation_queue enable row level security;
alter table admin_private.automation_queue force row level security;

revoke all on admin_private.automation_definitions, admin_private.automation_runs,
  admin_private.automation_queue from public, anon, authenticated;
grant select, insert, update on admin_private.automation_definitions to service_role;
grant select, insert, update on admin_private.automation_runs to service_role;
grant select, insert, update on admin_private.automation_queue to service_role;

-- Do not enable any automation from this foundation migration.
