-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261022072751 grant_public_profile_columns_select
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Allow public author cards and follower counts to be read without exposing private profile columns.
-- Keep birthdate and persona_presets inaccessible through direct table SELECT.
grant select (id, handle, nickname, avatar_url, bio, follower_count)
on table public.profiles to anon, authenticated;
