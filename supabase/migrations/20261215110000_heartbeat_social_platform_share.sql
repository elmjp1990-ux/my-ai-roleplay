alter table private.heartbeat_task_events
  add column if not exists share_platform text;

alter table private.heartbeat_task_events
  drop constraint if exists heartbeat_task_events_share_platform_check;

alter table private.heartbeat_task_events
  add constraint heartbeat_task_events_share_platform_check
  check (share_platform is null or share_platform in ('line','facebook','instagram'));

comment on column private.heartbeat_task_events.share_platform is
  'Social platform explicitly selected from the public character page for a daily share task.';

drop function if exists public.record_heartbeat_daily_share();

create function public.record_heartbeat_daily_share(p_platform text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_today date := (pg_catalog.now() at time zone 'Asia/Taipei')::date;
  v_inserted bigint;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode='28000';
  end if;
  if not public.account_is_active() then
    raise exception 'account_deletion_pending' using errcode='42501';
  end if;
  if p_platform is null or p_platform not in ('line','facebook','instagram') then
    raise exception 'invalid_share_platform' using errcode='22023';
  end if;

  -- Serialize a user's daily share attempts so switching platforms cannot create
  -- multiple events or rewards on the same Taipei calendar day.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text || ':' || v_today::text, 0)
  );

  if exists (
    select 1 from private.heartbeat_task_events
    where user_id=v_user_id
      and event_type='daily_share'
      and event_date_taipei=v_today
  ) then
    return pg_catalog.jsonb_build_object(
      'status','already_recorded',
      'event_date',v_today
    );
  end if;

  insert into private.heartbeat_task_events(
    user_id,event_type,source_ref,occurred_at,event_date_taipei,share_platform
  )
  values(
    v_user_id,'daily_share',v_today::text,pg_catalog.now(),v_today,p_platform
  )
  on conflict(user_id,event_type,source_ref) do nothing
  returning id into v_inserted;

  return pg_catalog.jsonb_build_object(
    'status',case when v_inserted is null then 'already_recorded' else 'recorded' end,
    'event_date',v_today,
    'platform',p_platform
  );
end;
$$;

revoke all on function public.record_heartbeat_daily_share(text) from public,anon;
grant execute on function public.record_heartbeat_daily_share(text) to authenticated;
