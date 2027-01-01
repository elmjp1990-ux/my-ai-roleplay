-- Historical source archive: exact SQL statements from TEST ledger version 20261021093628 (add_character_phone_settings).
-- Captured 2027-01-02 from supabase_migrations.schema_migrations.statements.
-- DO NOT APPLY FROM THIS DRAFT DIRECTORY. Preserve this body when reconstructing history.

alter table public.characters
  add column if not exists phone_settings jsonb not null default '{}'::jsonb;

alter table public.characters
  add constraint characters_phone_settings_object
  check (jsonb_typeof(phone_settings) = 'object');
