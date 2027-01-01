-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261016093844 validate_shared_group_scene_mode_constraint
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

ALTER TABLE public.chat_groups VALIDATE CONSTRAINT chat_groups_scene_mode_shared_only;
