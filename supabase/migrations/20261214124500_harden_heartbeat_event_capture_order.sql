-- Make event capture resilient to the order in which chat settlement, completion,
-- assistant-message persistence, Encounter receipts, and publication approval occur.
create or replace function private.capture_heartbeat_chat_turn()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status='settled'
     and (tg_op='INSERT'
       or old.status is distinct from new.status
       or old.assistant_message_id is distinct from new.assistant_message_id)
     and new.assistant_message_id is not null
     and exists (
       select 1 from public.chat_messages m
       where m.id=new.assistant_message_id and m.session_id=new.session_id
         and m.role='assistant' and m.deleted_at is null and length(btrim(m.content))>0
     ) then
    perform private.record_heartbeat_task_event(new.user_id,'chat_turn',new.turn_id::text,
      coalesce(new.settled_at,new.updated_at,new.created_at));
  end if;
  return new;
end;
$$;

drop trigger if exists heartbeat_capture_chat_turn on public.chat_turn_charges;
create trigger heartbeat_capture_chat_turn
after insert or update of status,assistant_message_id on public.chat_turn_charges
for each row execute function private.capture_heartbeat_chat_turn();

create or replace function private.capture_heartbeat_group_turn()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status='completed'
     and (tg_op='INSERT' or old.status is distinct from new.status)
     and exists (
       select 1 from public.chat_group_turn_charges c
       where c.group_turn_id=new.id and c.user_id=new.user_id and c.status='settled'
     ) then
    perform private.record_heartbeat_task_event(new.user_id,'group_chat_turn',new.id::text,
      coalesce(new.completed_at,new.created_at));
  end if;
  return new;
end;
$$;

drop trigger if exists heartbeat_capture_group_turn on public.chat_group_turns;
create trigger heartbeat_capture_group_turn
after insert or update of status on public.chat_group_turns
for each row execute function private.capture_heartbeat_group_turn();

create or replace function private.capture_heartbeat_group_charge()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_turn record;
begin
  if new.status='settled' and (tg_op='INSERT' or old.status is distinct from new.status) then
    select t.id,t.user_id,t.status,coalesce(t.completed_at,t.created_at) as occurred_at
      into v_turn
    from public.chat_group_turns t
    where t.id=new.group_turn_id and t.user_id=new.user_id;
    if v_turn.id is not null and v_turn.status='completed' then
      perform private.record_heartbeat_task_event(v_turn.user_id,'group_chat_turn',
        v_turn.id::text,v_turn.occurred_at);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists heartbeat_capture_group_charge on public.chat_group_turn_charges;
create trigger heartbeat_capture_group_charge
after insert or update of status on public.chat_group_turn_charges
for each row execute function private.capture_heartbeat_group_charge();

create or replace function private.capture_heartbeat_encounter_charge()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_receipt record;
begin
  if new.status='settled'
     and (tg_op='INSERT'
       or old.status is distinct from new.status
       or old.assistant_message_id is distinct from new.assistant_message_id) then
    select r.user_id,r.turn_id,r.created_at
      into v_receipt
    from public.encounter_turn_interaction_receipts r
    join public.chat_sessions s on s.id=new.session_id
    where r.turn_id=new.turn_id and r.user_id=new.user_id
      and s.chat_mode='encounter' and s.deleted_at is null;
    if v_receipt.turn_id is not null then
      perform private.record_heartbeat_task_event(v_receipt.user_id,'encounter_interaction',
        v_receipt.turn_id::text,v_receipt.created_at);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists heartbeat_capture_encounter_charge on public.chat_turn_charges;
create trigger heartbeat_capture_encounter_charge
after insert or update of status,assistant_message_id on public.chat_turn_charges
for each row execute function private.capture_heartbeat_encounter_charge();

create or replace function private.capture_heartbeat_character_published()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.first_published_at is not null
     and new.visibility='public' and new.review_status='approved'
     and new.deleted_at is null and new.account_archived_at is null
     and new.author_id is not null then
    perform private.record_heartbeat_task_event(new.author_id,'character_published',
      new.id::text,new.first_published_at);
  end if;
  return new;
end;
$$;

drop trigger if exists heartbeat_capture_character_published on public.characters;
create trigger heartbeat_capture_character_published
after insert or update of first_published_at,visibility,review_status,deleted_at,account_archived_at,author_id
on public.characters
for each row execute function private.capture_heartbeat_character_published();

revoke all on function private.capture_heartbeat_group_charge() from public,anon,authenticated;
revoke all on function private.capture_heartbeat_encounter_charge() from public,anon,authenticated;
