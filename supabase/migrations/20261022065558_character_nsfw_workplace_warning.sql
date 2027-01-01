-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261022065558 character_nsfw_workplace_warning
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

alter table public.characters
  add column if not exists nsfw_workplace_warning boolean not null default false;
