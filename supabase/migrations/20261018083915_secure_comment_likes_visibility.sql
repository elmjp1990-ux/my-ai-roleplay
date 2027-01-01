-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018083915 secure_comment_likes_visibility
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

drop policy if exists "comment_likes_select_visible" on public.character_comment_likes;
create policy "comment_likes_select_visible" on public.character_comment_likes
for select to anon, authenticated
using (exists (
  select 1 from public.character_comments c
  where c.id = character_comment_likes.comment_id
    and (
      c.author_id = (select auth.uid())
      or exists (select 1 from public.characters ch where ch.id = c.character_id and ch.author_id = (select auth.uid()))
      or (
        c.is_whisper = false
        and exists (
          select 1 from public.characters ch
          where ch.id = c.character_id and ch.visibility = 'public' and ch.deleted_at is null
        )
      )
    )
));
