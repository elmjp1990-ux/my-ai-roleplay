-- POYOZZ admin RBAC foundation.
-- The admin schema is intentionally outside the PostgREST-exposed public schema.
-- Only service_role (used by trusted server-side functions) can access these tables.

create schema if not exists admin_private;
revoke all on schema admin_private from public, anon, authenticated;
grant usage on schema admin_private to service_role;

create table admin_private.roles (
  role_key text primary key,
  display_name text not null,
  description text not null default '',
  is_system boolean not null default true,
  created_at timestamptz not null default now(),
  constraint admin_roles_key_format check (role_key ~ '^[a-z][a-z0-9_]{1,63}$')
);

create table admin_private.permissions (
  permission_key text primary key,
  description text not null,
  created_at timestamptz not null default now(),
  constraint admin_permissions_key_format check (permission_key ~ '^[a-z][a-z0-9_.]{1,95}$')
);

create table admin_private.role_permissions (
  role_key text not null references admin_private.roles(role_key) on delete cascade,
  permission_key text not null references admin_private.permissions(permission_key) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (role_key, permission_key)
);

create table admin_private.memberships (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role_key text not null references admin_private.roles(role_key) on delete restrict,
  is_active boolean not null default true,
  valid_until timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_membership_validity check (valid_until is null or valid_until > created_at)
);

create index admin_memberships_role_active_idx
  on admin_private.memberships(role_key, is_active)
  where is_active = true;

create table admin_private.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_email_snapshot text,
  actor_role_snapshot text,
  action_key text not null,
  target_type text,
  target_id text,
  request_id uuid,
  outcome text not null default 'success'
    check (outcome in ('success', 'denied', 'failure', 'pending')),
  reason text,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default now(),
  constraint admin_audit_action_key_nonempty check (length(trim(action_key)) > 0)
);

create index admin_audit_logs_created_at_idx
  on admin_private.audit_logs(created_at desc);
create index admin_audit_logs_actor_created_idx
  on admin_private.audit_logs(actor_user_id, created_at desc);
create index admin_audit_logs_target_idx
  on admin_private.audit_logs(target_type, target_id, created_at desc);

create table admin_private.action_requests (
  id uuid primary key default gen_random_uuid(),
  action_key text not null,
  requested_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete set null,
  target_type text,
  target_id text,
  reason text not null,
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'executed', 'expired', 'cancelled')),
  idempotency_key text not null unique,
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  executed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_action_reason_nonempty check (length(trim(reason)) > 0),
  constraint admin_action_approval_separation check (approved_by is null or approved_by <> requested_by)
);

create index admin_action_requests_status_created_idx
  on admin_private.action_requests(status, created_at);

-- All admin tables are server-only. RLS is enabled as defense in depth.
alter table admin_private.roles enable row level security;
alter table admin_private.roles force row level security;
alter table admin_private.permissions enable row level security;
alter table admin_private.permissions force row level security;
alter table admin_private.role_permissions enable row level security;
alter table admin_private.role_permissions force row level security;
alter table admin_private.memberships enable row level security;
alter table admin_private.memberships force row level security;
alter table admin_private.audit_logs enable row level security;
alter table admin_private.audit_logs force row level security;
alter table admin_private.action_requests enable row level security;
alter table admin_private.action_requests force row level security;

revoke all on all tables in schema admin_private from public, anon, authenticated;
grant select on admin_private.roles, admin_private.permissions, admin_private.role_permissions,
  admin_private.memberships to service_role;
grant select, insert on admin_private.audit_logs to service_role;
grant select, insert, update on admin_private.action_requests to service_role;

-- Audit records are append-only, including for service_role application paths.
create or replace function admin_private.reject_audit_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, admin_private
as $$
begin
  raise exception 'admin audit logs are append-only';
end;
$$;

revoke all on function admin_private.reject_audit_mutation() from public, anon, authenticated;
create trigger admin_audit_logs_immutable
before update or delete on admin_private.audit_logs
for each row execute function admin_private.reject_audit_mutation();

-- Server-side permission check. Call only after verifying the caller's Supabase JWT.
create or replace function admin_private.has_permission(
  p_user_id uuid,
  p_permission_key text
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, admin_private
as $$
  select exists (
    select 1
    from admin_private.memberships m
    join admin_private.role_permissions rp on rp.role_key = m.role_key
    where m.user_id = p_user_id
      and m.is_active = true
      and (m.valid_until is null or m.valid_until > now())
      and rp.permission_key = p_permission_key
  )
  or exists (
    select 1
    from admin_private.memberships m
    where m.user_id = p_user_id
      and m.role_key = 'super_admin'
      and m.is_active = true
      and (m.valid_until is null or m.valid_until > now())
  );
$$;

revoke all on function admin_private.has_permission(uuid, text) from public, anon, authenticated;
grant execute on function admin_private.has_permission(uuid, text) to service_role;

insert into admin_private.roles(role_key, display_name, description) values
  ('super_admin', '超級管理員', '完整管理權限及管理員授權'),
  ('operations_admin', '營運管理員', '角色、活動、公告及自動化營運'),
  ('support_admin', '客服管理員', '玩家查詢與客服協助'),
  ('finance_admin', '財務管理員', '訂單、訂閱及帳務核對'),
  ('technical_admin', '技術管理員', '系統、AI、任務與技術監控')
on conflict (role_key) do update
set display_name = excluded.display_name, description = excluded.description;

insert into admin_private.permissions(permission_key, description) values
  ('dashboard.read', '查看管理總覽'),
  ('automation.read', '查看自動化任務'),
  ('automation.manage', '管理自動化任務'),
  ('ai.read', '查看 AI 用量與錯誤'),
  ('ai.manage', '管理 AI 設定與任務'),
  ('players.read', '查詢玩家資料'),
  ('players.update', '更新允許修改的玩家資料'),
  ('players.status.manage', '管理玩家帳號狀態'),
  ('characters.read', '查看角色資料'),
  ('characters.manage', '管理角色內容'),
  ('payments.read', '查看訂單與付款紀錄'),
  ('payments.manage', '處理訂單與退款流程'),
  ('wallet.read', '查看鑽石帳務'),
  ('wallet.adjust', '執行經核准的鑽石調整'),
  ('content.read', '查看公告與活動'),
  ('content.manage', '管理公告與活動'),
  ('assets.read', '查看素材'),
  ('assets.manage', '管理素材'),
  ('system.read', '查看系統狀態'),
  ('system.manage', '管理允許的系統設定'),
  ('admin.memberships.read', '查看管理員名單與角色'),
  ('admin.memberships.manage', '新增、停用及調整管理員權限'),
  ('audit.read', '查看管理操作稽核紀錄'),
  ('admin.actions.approve', '核准需雙人覆核的高風險操作')
on conflict (permission_key) do update
set description = excluded.description;

-- Role permissions are explicit allow-lists. Super admin is handled as a server-side override.
insert into admin_private.role_permissions(role_key, permission_key)
select 'operations_admin', permission_key
from admin_private.permissions
where permission_key in (
  'dashboard.read', 'automation.read', 'automation.manage', 'ai.read',
  'players.read', 'players.update', 'characters.read', 'characters.manage',
  'content.read', 'content.manage', 'assets.read', 'assets.manage', 'audit.read'
)
on conflict do nothing;

insert into admin_private.role_permissions(role_key, permission_key)
select 'support_admin', permission_key
from admin_private.permissions
where permission_key in (
  'dashboard.read', 'players.read', 'players.update', 'characters.read',
  'payments.read'
)
on conflict do nothing;

insert into admin_private.role_permissions(role_key, permission_key)
select 'finance_admin', permission_key
from admin_private.permissions
where permission_key in (
  'dashboard.read', 'players.read', 'payments.read', 'payments.manage',
  'wallet.read', 'wallet.adjust', 'audit.read', 'admin.actions.approve'
)
on conflict do nothing;

insert into admin_private.role_permissions(role_key, permission_key)
select 'technical_admin', permission_key
from admin_private.permissions
where permission_key in (
  'dashboard.read', 'automation.read', 'automation.manage', 'ai.read', 'ai.manage',
  'players.read', 'characters.read', 'system.read', 'system.manage', 'audit.read'
)
on conflict do nothing;

-- Initial TEST bootstrap: grant exactly the explicitly designated, existing Auth user.
do $$
declare
  v_user_id uuid;
begin
  select id into v_user_id
  from auth.users
  where lower(email) = lower('poyozz2026@gmail.com')
    and deleted_at is null
  limit 1;

  if v_user_id is null then
    raise exception 'Initial POYOZZ TEST super-admin account was not found';
  end if;

  insert into admin_private.memberships(user_id, role_key, is_active, created_by)
  values (v_user_id, 'super_admin', true, v_user_id)
  on conflict (user_id) do update
    set role_key = 'super_admin', is_active = true, valid_until = null, updated_at = now();
end;
$$;

insert into admin_private.audit_logs(
  actor_user_id, actor_email_snapshot, actor_role_snapshot,
  action_key, target_type, target_id, outcome, reason, metadata
)
select
  id, email, 'super_admin',
  'admin.bootstrap.super_admin',
  'admin_membership', id::text, 'success',
  'Initial TEST environment super-admin bootstrap',
  jsonb_build_object('role_key', 'super_admin', 'environment', 'TEST')
from auth.users
where lower(email) = lower('poyozz2026@gmail.com')
  and deleted_at is null;
