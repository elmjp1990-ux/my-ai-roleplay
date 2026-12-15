-- Heartbeat Journey: count encounter interactions toward daily companionship,
-- and replace the standalone encounter task with a successful memory-photo task.
-- Existing encounter events remain in the ledger and continue to count toward the
-- daily companionship total; the new photo event is recorded only after generation succeeds.

alter table private.heartbeat_task_events
  drop constraint if exists heartbeat_task_events_event_type_check;

alter table private.heartbeat_task_events
  add constraint heartbeat_task_events_event_type_check
  check (event_type in (
    'chat_turn',
    'group_chat_turn',
    'public_comment',
    'encounter_interaction',
    'character_published',
    'daily_share',
    'memory_photo_generated'
  ));

create index if not exists heartbeat_task_events_user_photo_date_idx
  on private.heartbeat_task_events(user_id, event_date_taipei)
  where event_type = 'memory_photo_generated';

create or replace function private.capture_heartbeat_memory_photo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'generated'
     and old.status is distinct from new.status
     and new.photo_id is not null then
    perform private.record_heartbeat_task_event(
      new.owner_id,
      'memory_photo_generated',
      new.request_id::text,
      coalesce(new.updated_at, pg_catalog.clock_timestamp())
    );
  end if;
  return new;
end;
$$;

drop trigger if exists heartbeat_capture_memory_photo
  on public.memory_photo_generation_charges;

create trigger heartbeat_capture_memory_photo
after update of status on public.memory_photo_generation_charges
for each row
execute function private.capture_heartbeat_memory_photo();

revoke all on function private.capture_heartbeat_memory_photo() from public, anon, authenticated;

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
  v_photo_today integer := 0;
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

  select count(distinct source_ref)::integer into v_chat_today
  from private.heartbeat_task_events
  where user_id=p_user_id
    and event_type in ('chat_turn','group_chat_turn','encounter_interaction')
    and event_date_taipei=v_today;

  select count(*)::integer into v_encounter_today
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='encounter_interaction'
    and event_date_taipei=v_today;

  select count(*)::integer into v_comment_today
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='public_comment'
    and event_date_taipei=v_today;

  select count(*)::integer into v_share_today
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='daily_share'
    and event_date_taipei=v_today;

  select count(*)::integer into v_photo_today
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='memory_photo_generated'
    and event_date_taipei=v_today;

  select count(*)::integer into v_chat_week
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type in ('chat_turn','group_chat_turn')
    and event_date_taipei between v_week_start and v_today;

  select count(distinct event_date_taipei)::integer into v_comment_days_week
  from private.heartbeat_task_events
  where user_id=p_user_id and event_type='public_comment'
    and event_date_taipei between v_week_start and v_today;

  -- A completed daily set consists of the four current daily tasks:
  -- 20 combined chat/encounter turns, one public comment, one share,
  -- and one successfully generated memory photo.
  select count(*)::integer into v_active_days_week
  from (
    select event_date_taipei
    from private.heartbeat_task_events
    where user_id=p_user_id
      and event_date_taipei between v_week_start and v_today
    group by event_date_taipei
    having count(distinct source_ref) filter (
      where event_type in ('chat_turn','group_chat_turn','encounter_interaction')
    ) >= 20
      and count(*) filter (where event_type='public_comment') >= 1
      and count(*) filter (where event_type='daily_share') >= 1
      and count(*) filter (where event_type='memory_photo_generated') >= 1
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
      ('daily_chat','daily','日常陪伴','與角色聊天或相遇累積成功互動 20 次',20,5,true),
      ('daily_comment','daily','留下心意','發表 1 則有效公開留言',1,2,true),
      ('daily_share','daily','分享心動','分享角色或內容 1 次',1,2,true),
      ('daily_memory_photo','daily','珍藏瞬間','成功生成 1 張回憶圖片',1,5,true),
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
      when 'daily_memory_photo' then v_photo_today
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
    'daily_progress_percent',pg_catalog.round((v_completed::numeric / 4) * 100)::integer,
    'tasks',v_tasks
  );
end;
$$;

revoke all on function private.heartbeat_task_state(uuid) from public, anon, authenticated;
