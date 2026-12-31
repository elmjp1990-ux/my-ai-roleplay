-- Keep audit actor identifiers immutable even if the Auth account is later deleted.
-- Audit history must not be rewritten by ON DELETE SET NULL.
alter table admin_private.audit_logs
  drop constraint if exists audit_logs_actor_user_id_fkey;
comment on column admin_private.audit_logs.actor_user_id is
  'Immutable actor UUID snapshot; intentionally not FK-linked so Auth deletion cannot rewrite audit history.';
