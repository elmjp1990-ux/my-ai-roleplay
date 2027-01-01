-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261016112651 restrict_story_reads_to_public_characters
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

DROP POLICY IF EXISTS "公開檢視故事" ON public.character_stories;
CREATE POLICY "公開檢視故事"
ON public.character_stories
FOR SELECT
TO anon, authenticated
USING (
  visibility = 'public'
  AND EXISTS (
    SELECT 1
    FROM public.characters c
    WHERE c.id = character_stories.character_id
      AND c.visibility = 'public'
      AND c.deleted_at IS NULL
  )
);
