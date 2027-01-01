-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018015010 add_group_player_persona_and_world_character
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

alter table public.chat_groups
  add column if not exists player_name text not null default '',
  add column if not exists player_persona text not null default '',
  add column if not exists world_character_id uuid null references public.characters(id) on delete set null;
alter table public.chat_groups
  add constraint chat_groups_player_name_length
    check (char_length(player_name) <= 80),
  add constraint chat_groups_player_persona_length
    check (char_length(player_persona) <= 3000);
