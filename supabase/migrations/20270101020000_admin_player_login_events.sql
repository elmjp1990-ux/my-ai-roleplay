create table if not exists admin_private.player_login_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  auth_session_id uuid not null,
  login_at timestamptz not null default clock_timestamp(),
  ip_address inet,
  user_agent text,
  auth_tag text,
  created_at timestamptz not null default clock_timestamp(),
  constraint player_login_events_session_unique unique (auth_session_id)
);
alter table admin_private.player_login_events enable row level security;
alter table admin_private.player_login_events force row level security;
revoke all on admin_private.player_login_events from anon, authenticated;
grant select, insert on admin_private.player_login_events to service_role;
grant usage, select on sequence admin_private.player_login_events_id_seq to service_role;

create or replace function admin_private.capture_player_login_session()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, admin_private
as $$
begin
  insert into admin_private.player_login_events
    (user_id, auth_session_id, login_at, ip_address, user_agent, auth_tag)
  values
    (new.user_id, new.id, coalesce(new.created_at, clock_timestamp()), new.ip, left(new.user_agent, 1000), left(new.tag, 120))
  on conflict (auth_session_id) do nothing;
  return new;
end;
$$;
revoke all on function admin_private.capture_player_login_session() from public, anon, authenticated;
drop trigger if exists poyozz_capture_player_login_session on auth.sessions;
create trigger poyozz_capture_player_login_session
after insert on auth.sessions
for each row execute function admin_private.capture_player_login_session();

create index if not exists player_login_events_user_login_idx
on admin_private.player_login_events (user_id, login_at desc);
create index if not exists player_login_events_login_at_idx
on admin_private.player_login_events (login_at desc);
