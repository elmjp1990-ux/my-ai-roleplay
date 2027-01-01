-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261019123547 create_private_personax_memory_photo_storage
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('personax-memory-photos', 'personax-memory-photos', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "Users can upload own PersonaX memory photos" on storage.objects;
create policy "Users can upload own PersonaX memory photos"
on storage.objects for insert to authenticated
with check (bucket_id = 'personax-memory-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can read own PersonaX memory photos" on storage.objects;
create policy "Users can read own PersonaX memory photos"
on storage.objects for select to authenticated
using (bucket_id = 'personax-memory-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can delete own PersonaX memory photos" on storage.objects;
create policy "Users can delete own PersonaX memory photos"
on storage.objects for delete to authenticated
using (bucket_id = 'personax-memory-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
