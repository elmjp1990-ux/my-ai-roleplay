-- The character editor loads worldview_tags from the author's character row.
-- Keep this as a single authenticated column grant; do not restore table-wide SELECT.
begin;

revoke select (worldview_tags) on table public.characters from public, anon, authenticated;
grant select (worldview_tags) on table public.characters to authenticated;

commit;
