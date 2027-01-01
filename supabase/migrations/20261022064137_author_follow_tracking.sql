-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261022064137 author_follow_tracking
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

create table if not exists public.author_follows (
  follower_id uuid not null references auth.users(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint author_follows_pkey primary key (follower_id, author_id),
  constraint author_follows_not_self check (follower_id <> author_id)
);

alter table public.profiles
  add column if not exists follower_count integer not null default 0;

create index if not exists author_follows_author_id_idx
  on public.author_follows (author_id);

alter table public.author_follows enable row level security;

drop policy if exists author_follows_select_own on public.author_follows;
create policy author_follows_select_own
  on public.author_follows for select
  to authenticated
  using ((select auth.uid()) = follower_id);

drop policy if exists author_follows_insert_own on public.author_follows;
create policy author_follows_insert_own
  on public.author_follows for insert
  to authenticated
  with check (
    (select auth.uid()) = follower_id
    and (select auth.uid()) <> author_id
  );

drop policy if exists author_follows_delete_own on public.author_follows;
create policy author_follows_delete_own
  on public.author_follows for delete
  to authenticated
  using ((select auth.uid()) = follower_id);

create or replace function public.sync_author_follower_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.profiles
       set follower_count = follower_count + 1
     where id = new.author_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.profiles
       set follower_count = greatest(follower_count - 1, 0)
     where id = old.author_id;
    return old;
  end if;
  return null;
end;
$$;

revoke all on function public.sync_author_follower_count() from public, anon, authenticated;

drop trigger if exists author_follows_sync_count on public.author_follows;
create trigger author_follows_sync_count
after insert or delete on public.author_follows
for each row execute function public.sync_author_follower_count();

grant select, insert, delete on public.author_follows to authenticated;
