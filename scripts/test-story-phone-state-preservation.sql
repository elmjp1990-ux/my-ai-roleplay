\set ON_ERROR_STOP on
BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $auth$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$auth$;
CREATE TABLE public.chat_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  chat_mode text NOT NULL,
  deleted_at timestamptz
);
INSERT INTO public.chat_sessions(id,user_id,chat_mode)
VALUES ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','story');

CREATE TABLE public.story_turn_evaluations (
  turn_id uuid PRIMARY KEY,
  session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  character_id uuid NOT NULL,
  affinity_delta integer NOT NULL DEFAULT 0,
  phone_events jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  applied_at timestamptz
);
CREATE TABLE public.chat_turn_charges (
  turn_id uuid PRIMARY KEY,
  status text NOT NULL
);
CREATE TABLE public.story_relationship_states (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  affinity integer NOT NULL DEFAULT 0,
  relationship_stage text NOT NULL DEFAULT 'unknown',
  turn_count_since_summary integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.story_phone_states (
  session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  character_id uuid NOT NULL,
  field_index smallint NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  source_turn_id uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (session_id, field_index)
);
CREATE TABLE public.story_phone_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  character_id uuid NOT NULL,
  turn_id uuid NOT NULL,
  event_index smallint NOT NULL,
  event_type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  UNIQUE (turn_id, event_index)
);
CREATE FUNCTION public.is_service_role_request() RETURNS boolean
LANGUAGE sql STABLE AS $service$
  SELECT current_setting('request.jwt.claim.role', true) = 'service_role'
$service$;
CREATE FUNCTION public.story_relationship_stage_for_affinity(integer) RETURNS text
LANGUAGE sql IMMUTABLE AS $stage$ SELECT 'unknown'::text $stage$;

INSERT INTO public.story_relationship_states(session_id,user_id,affinity,relationship_stage)
VALUES ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',0,'unknown');

-- A prior applied turn contains recoverable state and a generic placeholder.
INSERT INTO public.story_turn_evaluations(turn_id,session_id,user_id,character_id,phone_events,status,created_at)
VALUES (
  '30000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '[{"event_type":"notification","title":"角色想法","body":"仍記得昨晚一起散步。"},{"event_type":"notification","title":"最近收到的訊息","body":"目前尚未有更新"}]'::jsonb,
  'applied',
  '2026-12-05T10:00:00Z'
);

\i supabase/migrations/20261206115631_preserve_story_phone_state_on_omitted_metadata.sql
\i supabase/migrations/20261207090000_story_phone_stable_field_identity.sql

DO $backfill$
DECLARE v_count integer; v_body text; v_field_id text;
BEGIN
  SELECT count(*) INTO v_count FROM public.story_phone_states;
  SELECT body, field_id INTO v_body, v_field_id FROM public.story_phone_states WHERE field_index = 0;
  IF v_count <> 1 OR v_body <> '仍記得昨晚一起散步。' THEN
    RAISE EXCEPTION 'phone state backfill did not restore the latest meaningful field';
  END IF;
  IF v_field_id <> 'legacy-0' THEN
    RAISE EXCEPTION 'legacy phone state did not receive a migration identity';
  END IF;
  IF EXISTS (SELECT 1 FROM public.story_phone_states WHERE field_index = 1) THEN
    RAISE EXCEPTION 'generic empty-state placeholder must not be restored';
  END IF;
END
$backfill$;

SELECT set_config('request.jwt.claim.role','service_role',true);
INSERT INTO public.chat_turn_charges(turn_id,status)
VALUES ('30000000-0000-4000-8000-000000000002','settled');
INSERT INTO public.story_turn_evaluations(turn_id,session_id,user_id,character_id,affinity_delta,phone_events,status)
VALUES (
  '30000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  0,'[]'::jsonb,'queued'
);
SELECT public.apply_story_turn_evaluation('30000000-0000-4000-8000-000000000002');

DO $omitted$
DECLARE v_body text;
BEGIN
  SELECT body INTO v_body FROM public.story_phone_states WHERE field_index = 0;
  IF v_body <> '仍記得昨晚一起散步。' THEN
    RAISE EXCEPTION 'an omitted phone_events array erased an existing snapshot';
  END IF;
END
$omitted$;

-- A non-empty shorter field list still removes fields the author actually removed.
INSERT INTO public.chat_turn_charges(turn_id,status)
VALUES ('30000000-0000-4000-8000-000000000003','settled');
INSERT INTO public.story_turn_evaluations(turn_id,session_id,user_id,character_id,affinity_delta,phone_events,status)
VALUES (
  '30000000-0000-4000-8000-000000000003',
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  0,'[{"event_type":"notification","field_id":"field-thoughts","title":"角色想法","body":"今天開始新的工作。"}]'::jsonb,'queued'
);
SELECT public.apply_story_turn_evaluation('30000000-0000-4000-8000-000000000003');

DO $update$
DECLARE v_count integer; v_body text; v_field_id text;
BEGIN
  SELECT count(*) INTO v_count FROM public.story_phone_states;
  SELECT body, field_id INTO v_body, v_field_id FROM public.story_phone_states WHERE field_index = 0;
  IF v_count <> 1 OR v_body <> '今天開始新的工作。' OR v_field_id <> 'field-thoughts' THEN
    RAISE EXCEPTION 'non-empty field list did not update current field and remove trailing author fields';
  END IF;
END
$update$;

ROLLBACK;
