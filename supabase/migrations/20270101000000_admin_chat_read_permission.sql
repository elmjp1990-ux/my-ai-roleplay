-- Add a dedicated, read-only permission for support and technical chat diagnostics.
insert into admin_private.permissions(permission_key, description)
values ('chats.read', '查看聊天室狀態與非內容型回合診斷')
on conflict (permission_key) do update
set description = excluded.description;

insert into admin_private.role_permissions(role_key, permission_key)
values
  ('support_admin', 'chats.read'),
  ('technical_admin', 'chats.read'),
  ('operations_admin', 'chats.read')
on conflict do nothing;
