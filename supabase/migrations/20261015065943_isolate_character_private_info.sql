-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261015065943 isolate_character_private_info
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

begin;

create table public.character_private_info (
  character_id uuid primary key
    references public.characters(id) on delete cascade,
  author_id uuid not null
    references public.profiles(id) on delete cascade,
  private_info text not null default ''
);

alter table public.character_private_info
  enable row level security;

revoke all on public.character_private_info
  from public, anon;

grant select, insert, update, delete
  on public.character_private_info
  to authenticated;

grant select, insert, update, delete
  on public.character_private_info
  to service_role;

create policy "Authors manage their own character private info"
on public.character_private_info
for all
to authenticated
using (
  author_id = (select auth.uid())
  and exists (
    select 1
    from public.characters c
    where c.id = character_id
      and c.author_id = (select auth.uid())
  )
)
with check (
  author_id = (select auth.uid())
  and exists (
    select 1
    from public.characters c
    where c.id = character_id
      and c.author_id = (select auth.uid())
  )
);

insert into public.character_private_info
  (character_id, author_id, private_info)
select id, author_id, coalesce(private_info, '')
from public.characters
on conflict (character_id) do update
set author_id = excluded.author_id,
    private_info = excluded.private_info;

commit;
