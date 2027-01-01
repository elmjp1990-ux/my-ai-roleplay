-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018083612 character_comments_cloud_rls
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

create table if not exists public.character_comments (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references public.characters(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (char_length(btrim(content)) between 1 and 2000),
  parent_id uuid null references public.character_comments(id) on delete set null,
  is_whisper boolean not null default false,
  is_deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists character_comments_character_created_idx
  on public.character_comments(character_id, created_at desc);
create index if not exists character_comments_author_idx
  on public.character_comments(author_id);
alter table public.character_comments enable row level security;
drop policy if exists "comments_select_visible" on public.character_comments;
create policy "comments_select_visible" on public.character_comments
for select to anon, authenticated
using (
  author_id = (select auth.uid())
  or exists (
    select 1 from public.characters ch
    where ch.id = character_comments.character_id
      and ch.author_id = (select auth.uid())
  )
  or (
    is_whisper = false
    and exists (
      select 1 from public.characters ch
      where ch.id = character_comments.character_id
        and ch.visibility = 'public'
        and ch.deleted_at is null
    )
  )
);
drop policy if exists "comments_insert_author" on public.character_comments;
create policy "comments_insert_author" on public.character_comments
for insert to authenticated
with check (
  author_id = (select auth.uid())
  and exists (
    select 1 from public.characters ch
    where ch.id = character_comments.character_id
      and ch.deleted_at is null
      and (ch.visibility = 'public' or ch.author_id = (select auth.uid()))
  )
  and (parent_id is null or exists (
    select 1 from public.character_comments parent
    where parent.id = character_comments.parent_id
      and parent.character_id = character_comments.character_id
  ))
);
drop policy if exists "comments_update_own" on public.character_comments;
create policy "comments_update_own" on public.character_comments
for update to authenticated
using (author_id = (select auth.uid()))
with check (author_id = (select auth.uid()));
drop policy if exists "comments_delete_own" on public.character_comments;
create policy "comments_delete_own" on public.character_comments
for delete to authenticated
using (author_id = (select auth.uid()));

create table if not exists public.character_comment_likes (
  comment_id uuid not null references public.character_comments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);
create index if not exists character_comment_likes_user_idx
  on public.character_comment_likes(user_id);
alter table public.character_comment_likes enable row level security;
drop policy if exists "comment_likes_select_visible" on public.character_comment_likes;
create policy "comment_likes_select_visible" on public.character_comment_likes
for select to anon, authenticated
using (exists (
  select 1 from public.character_comments c
  where c.id = character_comment_likes.comment_id
));
drop policy if exists "comment_likes_insert_own" on public.character_comment_likes;
create policy "comment_likes_insert_own" on public.character_comment_likes
for insert to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.character_comments c
    where c.id = character_comment_likes.comment_id
      and c.is_deleted = false
  )
);
drop policy if exists "comment_likes_delete_own" on public.character_comment_likes;
create policy "comment_likes_delete_own" on public.character_comment_likes
for delete to authenticated
using (user_id = (select auth.uid()));

grant select on public.character_comments to anon, authenticated;
grant insert, update, delete on public.character_comments to authenticated;
grant select on public.character_comment_likes to anon, authenticated;
grant insert, delete on public.character_comment_likes to authenticated;
