-- Authenticated, self-scoped admin context RPCs.
-- These functions never accept a user id; identity always comes from auth.uid().
create or replace function public.admin_get_my_context()
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, admin_private
as $$
declare
  v_user_id uuid := auth.uid();
  v_role_key text;
  v_permissions jsonb;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  select m.role_key into v_role_key
  from admin_private.memberships m
  where m.user_id = v_user_id
    and m.is_active = true
    and (m.valid_until is null or m.valid_until > now());

  if v_role_key is null then
    return jsonb_build_object('is_admin', false, 'role_key', null, 'permissions', '[]'::jsonb);
  end if;

  if v_role_key = 'super_admin' then
    select coalesce(jsonb_agg(p.permission_key order by p.permission_key), '[]'::jsonb)
      into v_permissions from admin_private.permissions p;
  else
    select coalesce(jsonb_agg(rp.permission_key order by rp.permission_key), '[]'::jsonb)
      into v_permissions from admin_private.role_permissions rp where rp.role_key = v_role_key;
  end if;

  insert into admin_private.audit_logs(
    actor_user_id, actor_role_snapshot, action_key, outcome, reason, metadata
  ) values (
    v_user_id, v_role_key, 'admin.session.context_read', 'success',
    'Authenticated admin context requested',
    jsonb_build_object('permission_count', jsonb_array_length(v_permissions))
  );

  return jsonb_build_object('is_admin', true, 'role_key', v_role_key, 'permissions', v_permissions);
end;
$$;

create or replace function public.admin_has_my_permission(p_permission_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, admin_private
as $$
declare v_user_id uuid := auth.uid();
begin
  if v_user_id is null or p_permission_key is null or length(trim(p_permission_key)) = 0 then
    return false;
  end if;
  return admin_private.has_permission(v_user_id, p_permission_key);
end;
$$;

revoke all on function public.admin_get_my_context() from public, anon, authenticated;
revoke all on function public.admin_has_my_permission(text) from public, anon, authenticated;
grant execute on function public.admin_get_my_context() to authenticated;
grant execute on function public.admin_has_my_permission(text) to authenticated;

comment on function public.admin_get_my_context() is
  'Returns only the caller own active admin role and permission keys; identity is derived from auth.uid().';
comment on function public.admin_has_my_permission(text) is
  'Checks a permission for auth.uid() only; never accepts a caller-supplied user id.';
