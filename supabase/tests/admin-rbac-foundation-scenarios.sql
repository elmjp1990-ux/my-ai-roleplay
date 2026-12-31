-- POYOZZ admin RBAC foundation security assertions.
-- Run with: psql <connection> -v ON_ERROR_STOP=1 -f supabase/tests/admin-rbac-foundation-scenarios.sql

do $$
declare
  v_admin_id uuid;
  v_super_count integer;
begin
  select id into v_admin_id
  from auth.users
  where lower(email) = lower('poyozz2026@gmail.com')
    and deleted_at is null;

  if v_admin_id is null then
    raise exception 'Expected bootstrap admin Auth user';
  end if;

  if not exists (
    select 1 from admin_private.memberships
    where user_id = v_admin_id and role_key = 'super_admin'
      and is_active and (valid_until is null or valid_until > now())
  ) then
    raise exception 'Bootstrap account is not an active super admin';
  end if;

  if not admin_private.has_permission(v_admin_id, 'dashboard.read') then
    raise exception 'Super admin must have dashboard.read';
  end if;

  if not admin_private.has_permission(v_admin_id, 'admin.memberships.manage') then
    raise exception 'Super admin must have admin.memberships.manage';
  end if;

  if admin_private.has_permission(gen_random_uuid(), 'dashboard.read') then
    raise exception 'Unknown user must not receive permissions';
  end if;

  if admin_private.has_permission(v_admin_id, 'unknown.permission') then
    raise exception 'Even super admins must not receive unknown permission keys';
  end if;

  if not has_function_privilege('authenticated', 'public.admin_get_my_context()', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_get_my_context()', 'EXECUTE') then
    raise exception 'Admin context RPC must be callable only by authenticated users';
  end if;

  if not has_function_privilege('authenticated', 'public.admin_has_my_permission(text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_has_my_permission(text)', 'EXECUTE') then
    raise exception 'Self permission RPC must be callable only by authenticated users';
  end if;

  if exists (
    select 1 from admin_private.role_permissions
    where role_key = 'support_admin' and permission_key = 'wallet.adjust'
  ) then
    raise exception 'Support role must not adjust wallets';
  end if;

  if exists (
    select 1 from admin_private.role_permissions
    where role_key = 'finance_admin' and permission_key = 'automation.manage'
  ) then
    raise exception 'Finance role must not manage automations';
  end if;

  if has_schema_privilege('anon', 'admin_private', 'USAGE')
     or has_schema_privilege('authenticated', 'admin_private', 'USAGE') then
    raise exception 'Client roles must not have admin_private schema usage';
  end if;

  if has_table_privilege('anon', 'admin_private.memberships', 'SELECT')
     or has_table_privilege('authenticated', 'admin_private.memberships', 'SELECT') then
    raise exception 'Client roles must not read admin memberships';
  end if;

  if has_function_privilege('anon', 'admin_private.has_permission(uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'admin_private.has_permission(uuid,text)', 'EXECUTE') then
    raise exception 'Client roles must not execute admin permission function';
  end if;

  if not exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'admin_private'
      and c.relname = 'audit_logs'
      and c.relrowsecurity and c.relforcerowsecurity
  ) then
    raise exception 'Audit log must enforce RLS';
  end if;

  if not exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'admin_private'
      and c.relname = 'audit_logs'
      and t.tgname = 'admin_audit_logs_immutable'
      and not t.tgisinternal
  ) then
    raise exception 'Audit log immutability trigger is missing';
  end if;

  select count(*) into v_super_count
  from admin_private.memberships m
  join auth.users u on u.id = m.user_id
  where m.role_key = 'super_admin' and m.is_active
    and u.deleted_at is null;

  if v_super_count <> 1 then
    raise exception 'Expected exactly one active bootstrap super admin, found %', v_super_count;
  end if;
end;
$$;

select 'admin_rbac_foundation: all assertions passed' as test_result;
