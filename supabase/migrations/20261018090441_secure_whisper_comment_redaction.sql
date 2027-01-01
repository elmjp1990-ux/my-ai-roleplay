-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018090441 secure_whisper_comment_redaction
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

create or replace function public.get_character_comments_safe(p_character_id uuid)
returns table (
  id uuid,
  character_id uuid,
  author_id uuid,
  content text,
  parent_id uuid,
  is_whisper boolean,
  is_deleted boolean,
  created_at timestamptz,
  updated_at timestamptz,
  is_redacted boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select auth.uid() as uid
  ), ch as (
    select c.id, c.author_id as character_author_id
    from public.characters c
    where c.id = p_character_id
      and c.visibility = 'public'
      and c.deleted_at is null
  )
  select
    cm.id,
    cm.character_id,
    cm.author_id,
    case
      when cm.is_deleted then cm.content
      when cm.is_whisper and cm.author_id <> me.uid and ch.character_author_id <> me.uid
        then '這是一則悄悄話留言'
      when parent.is_whisper and cm.author_id <> me.uid and ch.character_author_id <> me.uid
        then '這是一則悄悄話留言'
      else cm.content
    end as content,
    cm.parent_id,
    cm.is_whisper,
    cm.is_deleted,
    cm.created_at,
    cm.updated_at,
    (
      (cm.is_whisper and cm.author_id <> me.uid and ch.character_author_id <> me.uid)
      or (parent.is_whisper and cm.author_id <> me.uid and ch.character_author_id <> me.uid)
    ) as is_redacted
  from public.character_comments cm
  join ch on ch.id = cm.character_id
  cross join me
  left join public.character_comments parent on parent.id = cm.parent_id
  where cm.character_id = p_character_id
    and (cm.is_whisper = false or cm.author_id = me.uid or ch.character_author_id = me.uid
         or parent.is_whisper = true);
$$;
revoke all on function public.get_character_comments_safe(uuid) from public;
grant execute on function public.get_character_comments_safe(uuid) to anon, authenticated;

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
  and (
    parent_id is null
    or exists (
      select 1 from public.character_comments parent
      where parent.id = character_comments.parent_id
        and parent.character_id = character_comments.character_id
        and (
          (not parent.is_whisper and not exists (
            select 1 from public.character_comments ancestor
            where ancestor.id = parent.parent_id and ancestor.is_whisper
          ))
          or parent.author_id = (select auth.uid())
          or exists (
            select 1 from public.characters owner_check
            where owner_check.id = parent.character_id and owner_check.author_id = (select auth.uid())
          )
        )
    )
  )
);
