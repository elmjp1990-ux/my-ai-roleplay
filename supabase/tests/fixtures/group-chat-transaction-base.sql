-- Minimal isolated schema contract for the group-chat transaction migration.
-- This is intentionally disposable and is never connected to Hosted Supabase.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY,
  aud text,
  role text,
  email text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
-- The Supabase Postgres image already provides auth.users and auth.uid().
-- Keep its Auth schema intact; tests use explicit user IDs through service RPCs.

CREATE TABLE public.account_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL
);

CREATE TABLE public.chat_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id),
  name text NOT NULL DEFAULT 'Test group',
  world_background text NOT NULL DEFAULT '',
  scene_mode text NOT NULL DEFAULT 'shared',
  player_name text,
  player_persona text,
  world_character_id uuid,
  background_mode text,
  background_memory_photo_id uuid,
  archived_at timestamptz,
  deleted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.chat_group_scenes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT 'Test scene',
  description text NOT NULL DEFAULT '',
  position smallint NOT NULL DEFAULT 1
);

CREATE TABLE public.chat_group_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  character_id uuid NOT NULL,
  position integer NOT NULL,
  scene_id uuid,
  character_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE public.chat_group_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  request_content text NOT NULL,
  status text NOT NULL DEFAULT 'completed',
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_group_turns_status_check CHECK (status = 'completed'),
  UNIQUE (group_id, request_key)
);

CREATE TABLE public.chat_group_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  scene_id uuid,
  turn_id uuid NOT NULL REFERENCES public.chat_group_turns(id) ON DELETE CASCADE,
  sequence_no integer NOT NULL,
  speaker_type text NOT NULL,
  character_id uuid,
  content text NOT NULL,
  speaker_snapshot jsonb,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, turn_id, sequence_no)
);

CREATE TABLE public.chat_group_turn_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  group_turn_id uuid NOT NULL UNIQUE REFERENCES public.chat_group_turns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  member_count integer NOT NULL,
  cost integer NOT NULL,
  silver_charged integer NOT NULL DEFAULT 0,
  diamonds_charged integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'settled',
  CONSTRAINT chat_group_turn_charges_status_check CHECK (status = 'settled'),
  CONSTRAINT chat_group_turn_charges_group_request_key UNIQUE (group_id, request_key)
);

CREATE TABLE public.wallet_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  silver_coins integer NOT NULL DEFAULT 0 CHECK (silver_coins >= 0),
  diamonds integer NOT NULL DEFAULT 0 CHECK (diamonds >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  currency_type text NOT NULL,
  amount integer NOT NULL,
  biz_type text NOT NULL,
  reference_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Minimal single-Story tables required to execute the shared memory-capacity migrations
-- in this isolated group-transaction fixture.
CREATE TABLE public.chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  chat_mode text NOT NULL DEFAULT 'story',
  deleted_at timestamptz,
  session_data jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Seed a legacy single-chat watermark before the unified migration is replayed.
INSERT INTO auth.users(id) VALUES
 ('70000000-0000-4000-8000-000000000001'),
 ('70000000-0000-4000-8000-000000000002');
INSERT INTO public.chat_sessions(id,user_id,session_data) VALUES
 ('71000000-0000-4000-8000-000000000001',
  '70000000-0000-4000-8000-000000000001',
  '{"lastReadAt":5000,"lastAssistantMessageAt":2000}'::jsonb);

CREATE TABLE public.chat_turn_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.chat_sessions(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  status text NOT NULL DEFAULT 'settled'
);

CREATE TABLE public.ai_model_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid REFERENCES public.chat_sessions(id),
  user_id uuid REFERENCES auth.users(id),
  generation_type text NOT NULL,
  batch_number integer,
  status text NOT NULL DEFAULT 'completed',
  summary text,
  important boolean NOT NULL DEFAULT false,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.is_service_role_request()
RETURNS boolean LANGUAGE sql STABLE AS $function$
  SELECT COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role';
$function$;

CREATE OR REPLACE FUNCTION public.append_chat_group_mock_turn(uuid, uuid, text)
RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;

GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public, auth TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public, auth TO service_role;

-- The invoker-rights list-preview RPC must have the same read grant as the app.
GRANT SELECT ON public.chat_groups, public.chat_group_messages TO authenticated;
