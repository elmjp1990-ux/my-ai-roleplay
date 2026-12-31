-- A super-admin bypasses role grants only for known permission keys.
-- Unknown permission strings must never resolve to true.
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
    select 1 from admin_private.permissions p
    where p.permission_key = p_permission_key
  )
  and (
    exists (
      select 1
      from admin_private.memberships m
      join admin_private.role_permissions rp on rp.role_key = m.role_key
      where m.user_id = p_user_id
        and m.is_active = true
        and (m.valid_until is null or m.valid_until > now())
        and rp.permission_key = p_permission_key
    )
    or exists (
      select 1 from admin_private.memberships m
      where m.user_id = p_user_id
        and m.role_key = 'super_admin'
        and m.is_active = true
        and (m.valid_until is null or m.valid_until > now())
    )
  );
$$;
revoke all on function admin_private.has_permission(uuid, text) from public, anon, authenticated;
grant execute on function admin_private.has_permission(uuid, text) to service_role;
