-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018090505 fix_whisper_safe_reads_and_reply_policy
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

create or replace function public.get_character_comments_safe(p_character_id uuid)
returns table (
  id uuid, character_id uuid, author_id uuid, content text, parent_id uuid,
  is_whisper boolean, is_deleted boolean, created_at timestamptz, updated_at timestamptz,
  is_redacted boolean
)
language sql stable security definer set search_path = ''
as $$
  with me as (select auth.uid() as uid),
  ch as (
    select c.id, c.author_id as character_author_id
    from public.characters c
    where c.id = p_character_id and c.visibility = 'public' and c.deleted_at is null
  )
  select cm.id, cm.character_id, cm.author_id,
    case
      when (cm.is_whisper or parent.is_whisper)
       and cm.author_id <> me.uid
       and ch.character_author_id <> me.uid
       and coalesce(parent.author_id, cm.author_id) <> me.uid
        then '這是一則悄悄話留言'
      else cm.content
    end,
    cm.parent_id, cm.is_whisper, cm.is_deleted, cm.created_at, cm.updated_at,
    (
      (cm.is_whisper or parent.is_whisper)
      and cm.author_id <> me.uid
      and ch.character_author_id <> me.uid
      and coalesce(parent.author_id, cm.author_id) <> me.uid
    ) as is_redacted
  from public.character_comments cm
  join ch on ch.id = cm.character_id
  cross join me
  left join public.character_comments parent on parent.id = cm.parent_id
  where cm.character_id = p_character_id
  order by cm.created_at asc;
$$;
revoke all on function public.get_character_comments_safe(uuid) from public;
grant execute on function public.get_character_comments_safe(uuid) to anon, authenticated;

create or replace function private.comment_reply_allowed(p_parent_id uuid, p_character_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.character_comments parent
    left join public.character_comments ancestor on ancestor.id = parent.parent_id
    left join public.characters ch on ch.id = parent.character_id
    where parent.id = p_parent_id
      and parent.character_id = p_character_id
      and (
        (not parent.is_whisper and coalesce(ancestor.is_whisper,false)=false)
        or parent.author_id = p_user_id
        or ch.author_id = p_user_id
      )
  );
$$;
revoke all on function private.comment_reply_allowed(uuid,uuid,uuid) from public, anon;
grant execute on function private.comment_reply_allowed(uuid,uuid,uuid) to authenticated;

drop policy if exists comments_insert_author on public.character_comments;
create policy comments_insert_author on public.character_comments
for insert to authenticated
with check (
  author_id = (select auth.uid())
  and exists (
    select 1 from public.characters ch
    where ch.id = character_comments.character_id
      and ch.deleted_at is null
      and (ch.visibility = 'public' or ch.author_id = (select auth.uid()))
  )
  and (parent_id is null or private.comment_reply_allowed(parent_id, character_id, (select auth.uid())))
);
