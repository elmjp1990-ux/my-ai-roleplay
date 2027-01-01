-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018103858 persist_persona_presets_on_profiles
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

alter table public.profiles add column if not exists persona_presets jsonb not null default '[]'::jsonb;

alter table public.profiles drop constraint if exists profiles_persona_presets_array_check;
alter table public.profiles add constraint profiles_persona_presets_array_check check (jsonb_typeof(persona_presets) = 'array' and jsonb_array_length(persona_presets) <= 30);
