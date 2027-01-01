-- Historical source archive: exact SQL statements from TEST ledger version 20261214234928 (heartbeat_daily_share_only).
-- Captured 2027-01-02 from supabase_migrations.schema_migrations.statements.
-- DO NOT APPLY FROM THIS DRAFT DIRECTORY. Preserve this body when reconstructing history.

-- Heartbeat Journey: authoritative task progress and idempotent silver rewards.
-- Daily periods use Asia/Taipei calendar dates; weekly periods begin Monday (Taipei).
create table if not exists private.heartbeat_task_claims (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id text not null,
  period_key text not null,
  reward_amount integer not null check (reward_amount > 0),
  claimed_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (user_id, task_id, period_key)
);

create index if not exists heartbeat_task_claims_user_time_idx
  on private.heartbeat_task_claims(user_id, claimed_at desc);

comment on table private.heartbeat_task_claims is
  'Idempotency ledger for Heartbeat Journey rewards; wallet credit and claim insert commit atomically.';

create or replace function private.heartbeat_task_state(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (pg_catalog.now() at time zone 'Asia/Taipei')::date;
  v_week_start date := date_trunc('week', pg_catalog.now() at time zone 'Asia/Taipei')::date;
  v_chat_today integer := 0;
  v_comment_today integer := 0;
  v_encounter_today integer := 0;
  v_share_today integer := 0;
  v_chat_week integer := 0;
  v_comment_days_week integer := 0;
  v_active_days_week integer := 0;
  v_chat_all integer := 0;
  v_comment_all integer := 0;
  v_published_all integer := 0;
  v_tasks jsonb := '[]'::jsonb;
  v_completed integer := 0;
  v_task record;
  v_progress integer;
  v_period_key text;
  v_claimed boolean;
begin
  if p_user_id is null then
    raise exception 'authentication_required' using errcode='28000';
  end if;

  select count(*)::integer into v_chat_today
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type in ('chat_turn','group_chat_turn')
    and event_date_taipei=v_today;

  select count(*)::integer into v_comment_today
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='public_comment'
    and event_date_taipei=v_today;

  select count(*)::integer into v_encounter_today
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='encounter_interaction'
    and event_date_taipei=v_today;

  select count(*)::integer into v_share_today
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='daily_share' and event_date_taipei=v_today;

  select count(*)::integer into v_chat_week
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type in ('chat_turn','group_chat_turn')
    and event_date_taipei between v_week_start and v_today;

  select count(distinct event_date_taipei)::integer into v_comment_days_week
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='public_comment'
    and event_date_taipei between v_week_start and v_today;

  select count(*)::integer into v_active_days_week
  from (
    select event_date_taipei
    from private.heartbeat_task_events
    where user_id=p_user_id
      and event_date_taipei between v_week_start and v_today
    group by event_date_taipei
    having count(*) filter (
      where event_type in ('chat_turn','group_chat_turn')
    ) >= 20
      and count(*) filter (where event_type='public_comment') >= 1
      and count(*) filter (where event_type='encounter_interaction') >= 1
  ) daily_done;

  select count(*)::integer into v_chat_all
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type in ('chat_turn','group_chat_turn');

  select count(*)::integer into v_comment_all
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='public_comment';

  select count(*)::integer into v_published_all
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='character_published';

  for v_task in
    select * from (values
      ('daily_chat','daily','日常陪伴','成功完成 20 次 AI 聊天回覆',20,8,true),
      ('daily_comment','daily','留下心意','發表 1 則有效公開留言',1,2,true),
      ('daily_share','daily','分享心動','分享角色或內容 1 次',1,2,true),
      ('daily_encounter','daily','命運相遇','完成 1 次相遇互動',1,2,true),
      ('weekly_chat','weekly','陪伴不間斷','一週成功完成 100 次 AI 聊天回覆',100,20,true),
      ('weekly_comment_days','weekly','心意累積','在 3 個不同日期留下有效留言',3,10,true),
      ('weekly_active_days','weekly','每週相伴','完成 5 天每日任務',5,20,true),
      ('achievement_first_chat','permanent','初次心動','首次成功完成聊天',1,5,true),
      ('achievement_chat_100','permanent','熟悉彼此','累計聊天 100 次',100,20,true),
      ('achievement_chat_500','permanent','默契漸深','累計聊天 500 次',500,50,true),
      ('achievement_chat_1000','permanent','心意相通','累計聊天 1,000 次',1000,100,true),
      ('achievement_first_comment','permanent','初次留言','首次發表有效公開留言',1,10,true),
      ('achievement_comments_10','permanent','人氣創作者','累計發表 10 則有效留言',10,30,true),
      ('achievement_first_publish','permanent','初次創作','首次成功建立並公開發布角色',1,100,true),
      ('achievement_publish_5','permanent','創作達人','累計成功公開發布 5 個角色',5,200,true)
    ) as tasks(task_id,period,title,description,target,reward,enabled)
  loop
    v_progress := case v_task.task_id
      when 'daily_chat' then v_chat_today
      when 'daily_comment' then v_comment_today
      when 'daily_share' then v_share_today
      when 'daily_encounter' then v_encounter_today
      when 'weekly_chat' then v_chat_week
      when 'weekly_comment_days' then v_comment_days_week
      when 'weekly_active_days' then v_active_days_week
      when 'achievement_first_chat' then v_chat_all
      when 'achievement_chat_100' then v_chat_all
      when 'achievement_chat_500' then v_chat_all
      when 'achievement_chat_1000' then v_chat_all
      when 'achievement_first_comment' then v_comment_all
      when 'achievement_comments_10' then v_comment_all
      when 'achievement_first_publish' then v_published_all
      when 'achievement_publish_5' then v_published_all
      else 0
    end;

    v_period_key := case v_task.period
      when 'daily' then v_today::text
      when 'weekly' then v_week_start::text
      else 'all_time'
    end;

    select exists (
      select 1 from private.heartbeat_task_claims c
      where c.user_id=p_user_id and c.task_id=v_task.task_id
        and c.period_key=v_period_key
    ) into v_claimed;

    if v_task.period='daily' and v_task.enabled and v_progress >= v_task.target then
      v_completed := v_completed + 1;
    end if;

    v_tasks := v_tasks || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id',v_task.task_id,
      'period',v_task.period,
      'title',v_task.title,
      'description',v_task.description,
      'target',v_task.target,
      'progress',least(v_progress,v_task.target),
      'reward',v_task.reward,
      'enabled',v_task.enabled,
      'disabled_reason',case when v_task.enabled then null else '任務尚未開放' end,
      'claimed',v_claimed,
      'claimable',(v_task.enabled and v_progress >= v_task.target and not v_claimed)
    ));
  end loop;

  return pg_catalog.jsonb_build_object(
    'today',v_today,
    'week_start',v_week_start,
    'daily_completed_count',v_completed,
    'daily_total',4,
    'daily_progress_percent',pg_catalog.round((v_completed::numeric / 3) * 100)::integer,
    'tasks',v_tasks
  );
end;
$$;

create or replace function public.get_heartbeat_task_progress()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode='28000';
  end if;
  if not public.account_is_active() then
    raise exception 'account_deletion_pending' using errcode='42501';
  end if;
  return private.heartbeat_task_state(v_user_id);
end;
$$;

create or replace function public.claim_heartbeat_task(p_task_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_state jsonb;
  v_task jsonb;
  v_period text;
  v_period_key text;
  v_reward integer;
  v_balance integer;
  v_claim_id bigint;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode='28000';
  end if;
  if not public.account_is_active() then
    raise exception 'account_deletion_pending' using errcode='42501';
  end if;
  if nullif(pg_catalog.btrim(p_task_id),'') is null or pg_catalog.length(p_task_id)>80 then
    raise exception 'invalid_task_id' using errcode='22023';
  end if;

  v_state := private.heartbeat_task_state(v_user_id);
  select x.task into v_task
  from pg_catalog.jsonb_array_elements(v_state->'tasks') as x(task)
  where x.task->>'id'=p_task_id
  limit 1;

  if v_task is null then
    raise exception 'unknown_task' using errcode='22023';
  end if;
  if coalesce((v_task->>'enabled')::boolean,false) is false then
    raise exception 'task_not_available' using errcode='22023';
  end if;
  if coalesce((v_task->>'claimable')::boolean,false) is false then
    if coalesce((v_task->>'claimed')::boolean,false) then
      return pg_catalog.jsonb_build_object('status','already_claimed','task_id',p_task_id);
    end if;
    raise exception 'task_not_completed' using errcode='22023';
  end if;

  v_period := v_task->>'period';
  v_period_key := case v_period
    when 'daily' then v_state->>'today'
    when 'weekly' then v_state->>'week_start'
    else 'all_time'
  end;
  v_reward := (v_task->>'reward')::integer;

  insert into private.heartbeat_task_claims(user_id,task_id,period_key,reward_amount)
  values(v_user_id,p_task_id,v_period_key,v_reward)
  on conflict(user_id,task_id,period_key) do nothing
  returning id into v_claim_id;

  if v_claim_id is null then
    return pg_catalog.jsonb_build_object('status','already_claimed','task_id',p_task_id);
  end if;

  update public.wallet_accounts
  set silver_coins=silver_coins+v_reward,updated_at=pg_catalog.now()
  where user_id=v_user_id
  returning silver_coins into v_balance;

  if v_balance is null then
    raise exception 'wallet_not_initialized' using errcode='P0001';
  end if;

  insert into public.wallet_transactions(user_id,currency_type,amount,biz_type,reference_id)
  values(v_user_id,'silver_coins',v_reward,'heartbeat_task_reward',
         'heartbeat:'||p_task_id||':'||v_period_key);

  return pg_catalog.jsonb_build_object(
    'status','granted',
    'task_id',p_task_id,
    'reward',v_reward,
    'silver_balance',v_balance,
    'period_key',v_period_key
  );
end;
$$;

revoke all on table private.heartbeat_task_claims from public,anon,authenticated;
revoke all on function private.heartbeat_task_state(uuid) from public,anon,authenticated;
revoke all on function public.get_heartbeat_task_progress() from public,anon;
revoke all on function public.claim_heartbeat_task(text) from public,anon;
grant select,insert,update,delete on private.heartbeat_task_claims to service_role;
grant usage,select on sequence private.heartbeat_task_claims_id_seq to service_role;
grant execute on function public.get_heartbeat_task_progress() to authenticated;
grant execute on function public.claim_heartbeat_task(text) to authenticated;


alter table private.heartbeat_task_events drop constraint if exists heartbeat_task_events_event_type_check;
alter table private.heartbeat_task_events add constraint heartbeat_task_events_event_type_check
check (event_type in ('chat_turn','group_chat_turn','public_comment','encounter_interaction','character_published','daily_share'));

create or replace function public.record_heartbeat_daily_share()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_today date := (pg_catalog.now() at time zone 'Asia/Taipei')::date;
  v_inserted bigint;
begin
  if v_user_id is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if not public.account_is_active() then raise exception 'account_deletion_pending' using errcode='42501'; end if;
  insert into private.heartbeat_task_events(user_id,event_type,source_ref,occurred_at,event_date_taipei)
  values(v_user_id,'daily_share',v_today::text,pg_catalog.now(),v_today)
  on conflict(user_id,event_type,source_ref) do nothing returning id into v_inserted;
  return pg_catalog.jsonb_build_object('status',case when v_inserted is null then 'already_recorded' else 'recorded' end,'event_date',v_today);
end;
$$;
revoke all on function public.record_heartbeat_daily_share() from public,anon;
grant execute on function public.record_heartbeat_daily_share() to authenticated;

