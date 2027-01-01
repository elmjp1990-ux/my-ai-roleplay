-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261023111142 guard_whisper_thread_cycles
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

create or replace function private.comment_is_whisper_thread(p_comment_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  with recursive thread as (
    select c.id, c.parent_id, c.is_whisper, array[c.id]::uuid[] as path
    from public.character_comments c
    where c.id = p_comment_id
    union all
    select parent.id, parent.parent_id, parent.is_whisper, child.path || parent.id
    from public.character_comments parent
    join thread child on child.parent_id = parent.id
    where not parent.id = any(child.path)
  )
  select coalesce(bool_or(thread.is_whisper), false)
  from thread;
$function$;
