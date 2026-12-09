-- Exercises the unified read-state table and RPCs on the disposable CI database.
\set ON_ERROR_STOP on

INSERT INTO public.chat_groups(id,owner_id,name) VALUES
 ('72000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001','owner-a'),
 ('72000000-0000-4000-8000-000000000002','70000000-0000-4000-8000-000000000002','owner-b');
INSERT INTO public.chat_group_turns(id,group_id,user_id,request_key,request_content,status)
VALUES ('73000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001',
 '70000000-0000-4000-8000-000000000001','74000000-0000-4000-8000-000000000001','clock skew test','completed');
INSERT INTO public.chat_group_messages(id,group_id,turn_id,sequence_no,speaker_type,content,created_at)
VALUES ('75000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001',
 '73000000-0000-4000-8000-000000000001',1,'character','latest assistant',to_timestamp(3));

SELECT set_config('request.jwt.claim.sub','70000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$
DECLARE
  v_read bigint;
  v_count integer;
BEGIN
  -- Existing single-chat JSON watermarks must be backfilled before first use.
  SELECT last_read_at INTO v_read
  FROM public.get_my_chat_conversation_read_states(
    'single',ARRAY['71000000-0000-4000-8000-000000000001']::uuid[]
  );
  IF v_read <> 0 THEN
    RAISE EXCEPTION 'future single-chat watermark was not reset: %',v_read;
  END IF;

  -- Legacy Date.now() values are clamped to the newest assistant message timestamp.
  v_read := public.mark_chat_conversation_read(
    'single','71000000-0000-4000-8000-000000000001',9000
  );
  IF v_read <> 2000 THEN RAISE EXCEPTION 'single read watermark was not clamped to latest assistant: %',v_read; END IF;
  IF (SELECT session_data->>'lastReadAt' FROM public.chat_sessions
      WHERE id='71000000-0000-4000-8000-000000000001') <> '2000' THEN
    RAISE EXCEPTION 'single compatibility watermark was not mirrored';
  END IF;

  -- The compatibility RPC remains monotonic while the stored watermark is valid.
  v_read := public.mark_chat_session_read(
    '71000000-0000-4000-8000-000000000001',1500
  );
  IF v_read <> 2000 THEN RAISE EXCEPTION 'legacy single RPC did not preserve a valid watermark: %',v_read; END IF;

  v_read := public.mark_chat_conversation_read(
    'group','72000000-0000-4000-8000-000000000001',9000
  );
  IF v_read <> 3000 THEN RAISE EXCEPTION 'group read watermark was not clamped to latest assistant: %',v_read; END IF;
  v_read := public.mark_chat_conversation_read(
    'group','72000000-0000-4000-8000-000000000001',2500
  );
  IF v_read <> 3000 THEN RAISE EXCEPTION 'valid group read watermark moved backwards: %',v_read; END IF;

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

-- Simulate an old device that persisted a future group read watermark. The
-- authenticated RPC must repair it back to the newest real assistant message.
UPDATE public.chat_conversation_read_states SET last_read_at=9000
WHERE user_id='70000000-0000-4000-8000-000000000001'
  AND conversation_type='group'
  AND conversation_id='72000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $future_group_repair$
DECLARE
  v_read bigint;
  v_now bigint;
BEGIN
  v_now := floor(extract(epoch FROM clock_timestamp() + interval '1 hour') * 1000)::bigint;
  v_read := public.mark_chat_conversation_read(
    'group','72000000-0000-4000-8000-000000000001',v_now
  );
  IF v_read <> 3000 THEN RAISE EXCEPTION 'future group watermark was not repaired: %',v_read; END IF;
END
$future_group_repair$;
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
