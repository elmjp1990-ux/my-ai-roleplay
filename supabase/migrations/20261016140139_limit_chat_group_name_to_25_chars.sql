-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261016140139 limit_chat_group_name_to_25_chars
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chat_groups_name_max_25' AND conrelid = 'public.chat_groups'::regclass) THEN ALTER TABLE public.chat_groups ADD CONSTRAINT chat_groups_name_max_25 CHECK (char_length(btrim(name)) BETWEEN 1 AND 25) NOT VALID; END IF; END $$;
