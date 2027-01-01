-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018115226 add_profile_birthdate
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

alter table public.profiles add column if not exists birthdate date;
