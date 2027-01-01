-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018084237 restrict_comment_table_grants
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

revoke all privileges on table public.character_comments from public, anon, authenticated;
grant select on table public.character_comments to anon, authenticated;
grant insert on table public.character_comments to authenticated;
grant update (content, updated_at, is_deleted) on table public.character_comments to authenticated;
revoke all privileges on table public.character_comment_likes from public, anon, authenticated;
grant select on table public.character_comment_likes to anon, authenticated;
grant insert, delete on table public.character_comment_likes to authenticated;
