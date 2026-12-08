-- Persist group-chat read watermarks per authenticated owner and group.
-- This is additive: existing browser watermarks are migrated by app.js without
-- advancing them to the newest message.
create table if not exists public.chat_group_read_states (
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid not null references public.chat_groups(id) on delete cascade,
  last_read_at timestamptz not null,
  updated_at timestamptz not null default clock_timestamp(),
  constraint chat_group_read_states_pkey primary key (user_id, group_id)
);

alter table public.chat_group_read_states enable row level security;
revoke all on table public.chat_group_read_states from public, anon, authenticated;

create or replace function public.mark_my_group_chat_read(
  p_group_id uuid,
  p_read_at timestamptz default null
)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_read_at timestamptz;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.chat_groups g
    where g.id = p_group_id
      and g.owner_id = v_uid
      and g.deleted_at is null
  ) then
    raise exception 'Group not found or access denied';
  end if;

  -- Clamp client timestamps to database time and never move a watermark backwards.
  v_read_at := least(coalesce(p_read_at, v_now), v_now);

  insert into public.chat_group_read_states (user_id, group_id, last_read_at, updated_at)
  values (v_uid, p_group_id, v_read_at, v_now)
  on conflict (user_id, group_id) do update
    set last_read_at = greatest(chat_group_read_states.last_read_at, excluded.last_read_at),
        updated_at = excluded.updated_at
  returning last_read_at into v_read_at;

  return v_read_at;
end;
$$;

create or replace function public.get_my_group_chat_read_states(p_group_ids uuid[])
returns table(group_id uuid, last_read_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select r.group_id, r.last_read_at
  from public.chat_group_read_states r
  join public.chat_groups g on g.id = r.group_id
  where r.user_id = auth.uid()
    and g.owner_id = auth.uid()
    and g.deleted_at is null
    and r.group_id = any(coalesce(p_group_ids, '{}'::uuid[]));
$$;

revoke all on function public.mark_my_group_chat_read(uuid, timestamptz) from public, anon;
revoke all on function public.get_my_group_chat_read_states(uuid[]) from public, anon;
grant execute on function public.mark_my_group_chat_read(uuid, timestamptz) to authenticated;
grant execute on function public.get_my_group_chat_read_states(uuid[]) to authenticated;
