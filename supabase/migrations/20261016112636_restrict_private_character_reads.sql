-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261016112636 restrict_private_character_reads
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

DROP POLICY IF EXISTS "characters_hide_soft_deleted_from_non_owner" ON public.characters;
CREATE POLICY "characters_hide_soft_deleted_from_non_owner"
ON public.characters
FOR SELECT
TO anon, authenticated
USING (
  author_id = (SELECT auth.uid())
  OR (visibility = 'public' AND deleted_at IS NULL)
);
