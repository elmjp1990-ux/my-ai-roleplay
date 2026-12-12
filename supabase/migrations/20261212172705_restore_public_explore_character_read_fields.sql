-- Restore the minimal public fields required by Explore and author character lists.
-- Never expose account_archived_at itself; only expose its boolean projection.
BEGIN;

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS account_is_archived boolean
  GENERATED ALWAYS AS (account_archived_at IS NOT NULL) STORED;

COMMENT ON COLUMN public.characters.account_is_archived IS
  'Boolean public-safe projection of account_archived_at; exposes no timestamp.';

GRANT SELECT (creator_display_name, account_is_archived)
  ON TABLE public.characters TO anon, authenticated;

COMMIT;
