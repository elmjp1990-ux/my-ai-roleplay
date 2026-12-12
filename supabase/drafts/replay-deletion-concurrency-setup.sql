-- DRAFT ONLY — disposable PostgreSQL concurrency-test setup.
-- Applied only after the rollback verification in the CI-owned ephemeral database.
-- The database is discarded when the workflow job ends; never run on hosted Supabase.
\set ON_ERROR_STOP on

CREATE SCHEMA IF NOT EXISTS storage;
DO $storage_stub$
BEGIN
  -- Reuse Supabase Local's protected storage.objects; create only the stub
  -- required by plain disposable PostgreSQL when the relation is absent.
  IF pg_catalog.to_regclass('storage.objects') IS NULL THEN
    CREATE TABLE storage.objects (bucket_id text NOT NULL, name text NOT NULL);
  END IF;
END;
$storage_stub$;

-- The two prerequisite incremental migrations (chat privilege hardening and
-- account_is_active) are already present in the current-state schema fixture.
-- Seed legacy rows before the migration installs first-publication origin triggers.
\i supabase/drafts/seed-character-deletion-legacy-fixtures.sql
\i supabase/migrations/20261212190000_account_deletion_worker_durable_lease.sql
\i supabase/migrations/20261212195000_account_deletion_preservation_and_chat_retention.sql
\i supabase/migrations/20261202100000_memory_photo_generation_billing.sql
\i supabase/migrations/20261208083536_image_generation_vouchers.sql
\i supabase/migrations/20261202120000_memory_photo_async_jobs.sql
\i supabase/migrations/20261212203000_account_deletion_memory_photo_generation_lock.sql
\i supabase/drafts/test-account-deletion-worker-lease-security.sql

INSERT INTO auth.users (id) VALUES
  ('10000000-0000-4000-8000-000000000030'),
  ('10000000-0000-4000-8000-000000000031'),
  ('10000000-0000-4000-8000-000000000032'),
  ('10000000-0000-4000-8000-000000000033'),
  ('10000000-0000-4000-8000-000000000034'),
  ('10000000-0000-4000-8000-000000000035'),
  ('10000000-0000-4000-8000-000000000036'),
  ('10000000-0000-4000-8000-000000000038'),
  ('10000000-0000-4000-8000-000000000039')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, handle, nickname) VALUES
  ('10000000-0000-4000-8000-000000000030', 'pr200-race-author', 'Race Test Author'),
  ('10000000-0000-4000-8000-000000000031', 'pr200-race-player', 'Race Test Player'),
  ('10000000-0000-4000-8000-000000000032', 'pr200-asset-author', 'Asset Test Author'),
  ('10000000-0000-4000-8000-000000000033', 'pr200-lease-author', 'Lease Test Author'),
  ('10000000-0000-4000-8000-000000000034', 'pr200-lease-author-2', 'Lease Test Author 2'),
  ('10000000-0000-4000-8000-000000000035', 'pr200-lease-race-claim', 'Lease Claim Race'),
  ('10000000-0000-4000-8000-000000000036', 'pr200-lease-race-cancel', 'Lease Cancel Race'),
  ('10000000-0000-4000-8000-000000000038', 'pr200-snapshot-author-a', 'Snapshot Author A'),
  ('10000000-0000-4000-8000-000000000039', 'pr200-snapshot-author-b', 'Snapshot Author B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.characters (id, author_id, name, visibility, review_status, rights_confirmed, first_published_at)
VALUES
  ('20000000-0000-4000-8000-000000000030', '10000000-0000-4000-8000-000000000030', 'Delete race character', 'public', 'approved', true, NULL),
  ('20000000-0000-4000-8000-000000000031', '10000000-0000-4000-8000-000000000030', 'Archive race character', 'public', 'approved', true, NULL),
  ('20000000-0000-4000-8000-000000000032', '10000000-0000-4000-8000-000000000032', 'Asset race draft A', 'private', 'draft', true, NULL),
  ('20000000-0000-4000-8000-000000000033', '10000000-0000-4000-8000-000000000032', 'Asset race target A', 'public', 'approved', true, NULL),
  ('20000000-0000-4000-8000-000000000034', '10000000-0000-4000-8000-000000000032', 'Asset race draft B', 'private', 'draft', true, NULL),
  ('20000000-0000-4000-8000-000000000035', '10000000-0000-4000-8000-000000000032', 'Asset race target B', 'public', 'approved', true, NULL),
  ('20000000-0000-4000-8000-000000000038', '10000000-0000-4000-8000-000000000038', 'Snapshot race character A', 'public', 'approved', true, pg_catalog.statement_timestamp()),
  ('20000000-0000-4000-8000-000000000039', '10000000-0000-4000-8000-000000000039', 'Snapshot race character B', 'public', 'approved', true, pg_catalog.statement_timestamp());

INSERT INTO public.character_schedules (
  id, character_id, weekday, day_type, start_time, end_time, location_key, activity
) VALUES (
  '40000000-0000-4000-8000-000000000031',
  '20000000-0000-4000-8000-000000000031',
  1, 'any', '09:00', '10:00', 'cafe', 'Initial schedule activity'
);

INSERT INTO public.character_private_info (character_id, author_id, private_info)
VALUES (
  '20000000-0000-4000-8000-000000000031',
  '10000000-0000-4000-8000-000000000030',
  'Concurrency fixture private info'
);

UPDATE public.characters
SET avatar_video_path =
  '10000000-0000-4000-8000-000000000032/20000000-0000-4000-8000-000000000034/avatar.mp4'
WHERE id = '20000000-0000-4000-8000-000000000034';

INSERT INTO public.character_illustrations (
  id, character_id, author_id, storage_path, asset_type, sort_order
) VALUES (
  '30000000-0000-4000-8000-000000000032',
  '20000000-0000-4000-8000-000000000032',
  '10000000-0000-4000-8000-000000000032',
  '10000000-0000-4000-8000-000000000032/20000000-0000-4000-8000-000000000032/30000000-0000-4000-8000-000000000032.jpg',
  'primary', 0
), (
  '30000000-0000-4000-8000-000000000034',
  '20000000-0000-4000-8000-000000000034',
  '10000000-0000-4000-8000-000000000032',
  '10000000-0000-4000-8000-000000000032/20000000-0000-4000-8000-000000000034/30000000-0000-4000-8000-000000000034.jpg',
  'primary', 0
);

-- Synthetic memory-photo race fixture. These records exist only in the disposable CI database.
INSERT INTO public.wallet_accounts (user_id, diamonds, silver_coins, image_generation_vouchers)
VALUES ('10000000-0000-4000-8000-000000000031', 100, 0, 0)
ON CONFLICT (user_id) DO UPDATE SET diamonds=100, image_generation_vouchers=0;

INSERT INTO public.chat_sessions (id,user_id,character_id,character_name,chat_mode)
VALUES ('50000000-0000-4000-8000-000000000037',
        '10000000-0000-4000-8000-000000000031',
        '20000000-0000-4000-8000-000000000030',
        'Memory photo lock race fixture','story')
ON CONFLICT (id) DO NOTHING;
