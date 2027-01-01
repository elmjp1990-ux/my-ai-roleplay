-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018084032 tighten_comment_mutation_permissions
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

revoke update on public.character_comments from authenticated;
grant update (content, updated_at, is_deleted) on public.character_comments to authenticated;
