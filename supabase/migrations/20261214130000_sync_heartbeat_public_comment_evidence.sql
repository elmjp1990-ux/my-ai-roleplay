-- Keep public-comment task evidence aligned with the current visibility/deletion state.
create or replace function private.capture_heartbeat_public_comment()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_eligible boolean := false;
begin
  if tg_op='UPDATE' and old.author_id is distinct from new.author_id then
    delete from private.heartbeat_task_events
    where event_type='public_comment' and source_ref=new.id::text and user_id=old.author_id;
  end if;

  select
    new.is_deleted is not true
    and coalesce(new.is_whisper,false) is false
    and not private.comment_is_whisper_thread(new.id)
    and exists (
      select 1 from public.characters c
      where c.id=new.character_id and c.visibility='public'
        and c.deleted_at is null and c.account_archived_at is null
    )
  into v_eligible;

  if v_eligible then
    perform private.record_heartbeat_task_event(new.author_id,'public_comment',new.id::text,new.created_at);
  else
    delete from private.heartbeat_task_events
    where event_type='public_comment' and source_ref=new.id::text and user_id=new.author_id;
  end if;
  return new;
end;
$$;

drop trigger if exists heartbeat_capture_public_comment on public.character_comments;
create trigger heartbeat_capture_public_comment
after insert or update of is_deleted,is_whisper,character_id,author_id on public.character_comments
for each row execute function private.capture_heartbeat_public_comment();

create or replace function private.sync_heartbeat_character_comment_events()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.visibility='public' and new.deleted_at is null and new.account_archived_at is null then
    insert into private.heartbeat_task_events(user_id,event_type,source_ref,occurred_at,event_date_taipei)
    select c.author_id,'public_comment',c.id::text,c.created_at,
           (c.created_at at time zone 'Asia/Taipei')::date
    from public.character_comments c
    where c.character_id=new.id
      and c.is_deleted is not true
      and coalesce(c.is_whisper,false) is false
      and not private.comment_is_whisper_thread(c.id)
    on conflict(user_id,event_type,source_ref) do nothing;
  else
    delete from private.heartbeat_task_events e
    where e.event_type='public_comment'
      and e.source_ref in (
        select c.id::text from public.character_comments c where c.character_id=new.id
      );
  end if;
  return new;
end;
$$;

drop trigger if exists heartbeat_sync_character_comment_events on public.characters;
create trigger heartbeat_sync_character_comment_events
after update of visibility,deleted_at,account_archived_at on public.characters
for each row execute function private.sync_heartbeat_character_comment_events();

revoke all on function private.sync_heartbeat_character_comment_events() from public,anon,authenticated;
