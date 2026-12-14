-- Defense in depth for private Heartbeat Journey ledgers and account classification.
alter table private.account_classifications enable row level security;
alter table private.heartbeat_task_events enable row level security;
alter table private.heartbeat_task_claims enable row level security;

revoke all on table private.account_classifications from public,anon,authenticated;
revoke all on table private.heartbeat_task_events from public,anon,authenticated;
revoke all on table private.heartbeat_task_claims from public,anon,authenticated;

grant select,insert,update,delete on private.account_classifications to service_role;
grant select,insert,update,delete on private.heartbeat_task_events to service_role;
grant select,insert,update,delete on private.heartbeat_task_claims to service_role;
