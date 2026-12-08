-- Exercises the unified read-state table and RPCs on the disposable CI database.
\set ON_ERROR_STOP on

INSERT INTO auth.users(id) VALUES
 ('70000000-0000-4000-8000-000000000001'),
 ('70000000-0000-4000-8000-000000000002');

INSERT INTO public.chat_sessions(id,user_id,session_data) VALUES
 ('71000000-0000-4000-8000-000000000001',
  '70000000-0000-4000-8000-000000000001',
  '{"lastReadAt":1000}'::jsonb);

INSERT INTO public.chat_groups(id,owner_id,name) VALUES
 ('72000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001','owner-a'),
 ('72000000-0000-4000-8000-000000000002','70000000-0000-4000-8000-000000000002','owner-b');

SELECT set_config('request.jwt.claim.sub','70000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$
DECLARE
  v_read bigint;
  v_count integer;
  v_now bigint;
BEGIN
  -- Existing single-chat JSON watermarks must be backfilled before first use.
  SELECT last_read_at INTO v_read
  FROM public.chat_conversation_read_states
  WHERE user_id=auth.uid()
    AND conversation_type='single'
    AND conversation_id='71000000-0000-4000-8000-000000000001';
  IF v_read <> 1000 THEN
    RAISE EXCEPTION 'single-chat watermark backfill mismatch: %',v_read;
  END IF;

  -- Both conversation types use the same mark RPC and millisecond watermark.
  v_read := public.mark_chat_conversation_read(
    'single','71000000-0000-4000-8000-000000000001',2000
  );
  IF v_read <> 2000 THEN RAISE EXCEPTION 'shared single read write failed: %',v_read; END IF;
  IF (SELECT session_data->>'lastReadAt' FROM public.chat_sessions
      WHERE id='71000000-0000-4000-8000-000000000001') <> '2000' THEN
    RAISE EXCEPTION 'single compatibility watermark was not mirrored';
  END IF;

  -- The legacy single RPC delegates to the same shared row and cannot move it back.
  v_read := public.mark_chat_session_read(
    '71000000-0000-4000-8000-000000000001',1500
  );
  IF v_read <> 2000 THEN RAISE EXCEPTION 'legacy single RPC did not delegate monotonically: %',v_read; END IF;

  v_read := public.mark_chat_conversation_read(
    'group','72000000-0000-4000-8000-000000000001',3000
  );
  IF v_read <> 3000 THEN RAISE EXCEPTION 'shared group read write failed: %',v_read; END IF;
  v_read := public.mark_chat_conversation_read(
    'group','72000000-0000-4000-8000-000000000001',2500
  );
  IF v_read <> 3000 THEN RAISE EXCEPTION 'group read watermark moved backwards: %',v_read; END IF;

  -- A client timestamp ahead of database time is clamped to the DB clock.
  v_read := public.mark_chat_conversation_read(
    'group','72000000-0000-4000-8000-000000000001',
    floor(extract(epoch FROM clock_timestamp() + interval '1 hour') * 1000)::bigint
  );
  v_now := floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  IF v_read > v_now THEN RAISE EXCEPTION 'future read watermark was not clamped'; END IF;

  SELECT count(*) INTO v_count
  FROM public.get_my_chat_conversation_read_states(
    'single',ARRAY['71000000-0000-4000-8000-000000000001']::uuid[]
  );
  IF v_count <> 1 THEN RAISE EXCEPTION 'single read-state query did not return owned row'; END IF;
  SELECT count(*) INTO v_count
  FROM public.get_my_chat_conversation_read_states(
    'group',ARRAY['72000000-0000-4000-8000-000000000001']::uuid[]
  );
  IF v_count <> 1 THEN RAISE EXCEPTION 'group read-state query did not return owned row'; END IF;

  BEGIN
    PERFORM public.mark_chat_conversation_read(
      'group','72000000-0000-4000-8000-000000000002',5000
    );
    RAISE EXCEPTION 'cross-owner group read write was accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub','70000000-0000-4000-8000-000000000002',false);
SET ROLE authenticated;
DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.get_my_chat_conversation_read_states(
    'group',ARRAY['72000000-0000-4000-8000-000000000001']::uuid[]
  );
  IF v_count <> 0 THEN RAISE EXCEPTION 'read-state query leaked another owner''s group'; END IF;
  BEGIN
    PERFORM public.mark_chat_conversation_read(
      'single','71000000-0000-4000-8000-000000000001',9000
    );
    RAISE EXCEPTION 'cross-owner single read write was accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
RESET ROLE;

DO $$
BEGIN
  IF has_table_privilege('authenticated','public.chat_conversation_read_states','SELECT') THEN
    RAISE EXCEPTION 'authenticated users must use owner-checked read-state RPCs, not direct table access';
  END IF;
END
$$;
