-- Backfill verified historical activity so permanent achievements and current periods
-- include valid actions that predate installation of the event triggers.
insert into private.heartbeat_task_events(user_id,event_type,source_ref,occurred_at,event_date_taipei)
select c.user_id,'chat_turn',c.turn_id::text,
       coalesce(c.settled_at,c.updated_at,c.created_at),
       (coalesce(c.settled_at,c.updated_at,c.created_at) at time zone 'Asia/Taipei')::date
from public.chat_turn_charges c
join public.chat_messages m
  on m.id=c.assistant_message_id and m.session_id=c.session_id
where c.status='settled'
  and c.assistant_message_id is not null
  and m.role='assistant' and m.deleted_at is null
  and length(btrim(m.content))>0
on conflict(user_id,event_type,source_ref) do nothing;

insert into private.heartbeat_task_events(user_id,event_type,source_ref,occurred_at,event_date_taipei)
select t.user_id,'group_chat_turn',t.id::text,
       coalesce(t.completed_at,t.created_at),
       (coalesce(t.completed_at,t.created_at) at time zone 'Asia/Taipei')::date
from public.chat_group_turns t
where t.status='completed'
  and exists (
    select 1 from public.chat_group_turn_charges c
    where c.group_turn_id=t.id and c.user_id=t.user_id and c.status='settled'
  )
on conflict(user_id,event_type,source_ref) do nothing;

insert into private.heartbeat_task_events(user_id,event_type,source_ref,occurred_at,event_date_taipei)
select c.author_id,'public_comment',c.id::text,c.created_at,
       (c.created_at at time zone 'Asia/Taipei')::date
from public.character_comments c
join public.characters ch on ch.id=c.character_id
where c.is_deleted is not true
  and coalesce(c.is_whisper,false) is false
  and not private.comment_is_whisper_thread(c.id)
  and ch.visibility='public'
  and ch.deleted_at is null
  and ch.account_archived_at is null
on conflict(user_id,event_type,source_ref) do nothing;

insert into private.heartbeat_task_events(user_id,event_type,source_ref,occurred_at,event_date_taipei)
select r.user_id,'encounter_interaction',r.turn_id::text,r.created_at,
       (r.created_at at time zone 'Asia/Taipei')::date
from public.encounter_turn_interaction_receipts r
join public.chat_turn_charges c on c.turn_id=r.turn_id and c.user_id=r.user_id
join public.chat_sessions s on s.id=c.session_id
where c.status='settled' and s.chat_mode='encounter' and s.deleted_at is null
on conflict(user_id,event_type,source_ref) do nothing;

insert into private.heartbeat_task_events(user_id,event_type,source_ref,occurred_at,event_date_taipei)
select ch.author_id,'character_published',ch.id::text,ch.first_published_at,
       (ch.first_published_at at time zone 'Asia/Taipei')::date
from public.characters ch
where ch.first_published_at is not null
  and ch.visibility='public'
  and ch.review_status='approved'
  and ch.deleted_at is null
  and ch.account_archived_at is null
  and ch.author_id is not null
on conflict(user_id,event_type,source_ref) do nothing;
