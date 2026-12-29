-- Contract assertions for the proactive queue migration.
-- Run only after 20261227100000_proactive_message_job_ledger.sql on a disposable DB.
\set ON_ERROR_STOP on

DO $proactive_schema_contract$
DECLARE
  v_source_default text;
  v_rls boolean;
  v_function_def text;
  v_job_constraints integer;
BEGIN
  SELECT column_default INTO v_source_default
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='chat_messages'
    AND column_name='message_source';
  IF v_source_default IS NULL OR v_source_default NOT LIKE '%turn_reply%' THEN
    RAISE EXCEPTION 'message_source must default ordinary replies to turn_reply';
  END IF;

  SELECT relrowsecurity INTO v_rls
  FROM pg_class WHERE oid='public.proactive_message_jobs'::regclass;
  IF NOT v_rls THEN RAISE EXCEPTION 'proactive job ledger must have RLS enabled'; END IF;

  IF has_table_privilege('anon','public.proactive_message_jobs','SELECT')
     OR has_table_privilege('authenticated','public.proactive_message_jobs','SELECT')
     OR has_table_privilege('public','public.proactive_message_jobs','SELECT') THEN
    RAISE EXCEPTION 'client/public roles must not read proactive job ledger directly';
  END IF;

  SELECT pg_get_functiondef(
    'public.queue_proactive_message_job(uuid,text,text,text,timestamptz)'::regprocedure
  ) INTO v_function_def;

  IF v_function_def NOT LIKE '%FOR UPDATE%'
     OR v_function_def NOT LIKE '%deleted_at IS NOT NULL%'
     OR v_function_def NOT LIKE '%archived%'
     OR v_function_def NOT LIKE '%archivedAt%'
     OR v_function_def NOT LIKE '%account_deletion_requests%'
     OR v_function_def NOT LIKE '%unread_proactive_cap%'
     OR v_function_def NOT LIKE '%read_without_player_reply%'
     OR v_function_def NOT LIKE '%player_active%'
     OR v_function_def NOT LIKE '%idempotency_key%' THEN
    RAISE EXCEPTION 'queue RPC missing expected server-side safety contracts';
  END IF;

  SELECT count(*) INTO v_job_constraints
  FROM pg_constraint
  WHERE conrelid='public.proactive_message_jobs'::regclass
    AND contype IN ('c','u','f');
  IF v_job_constraints < 8 THEN
    RAISE EXCEPTION 'job ledger expected constraints/FKs missing: %',v_job_constraints;
  END IF;

  IF NOT has_function_privilege('service_role',
      'public.queue_proactive_message_job(uuid,text,text,text,timestamptz)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute the queue RPC';
  END IF;
  IF has_function_privilege('authenticated',
      'public.queue_proactive_message_job(uuid,text,text,text,timestamptz)','EXECUTE')
     OR has_function_privilege('anon',
      'public.queue_proactive_message_job(uuid,text,text,text,timestamptz)','EXECUTE') THEN
    RAISE EXCEPTION 'queue RPC must not be executable by client roles';
  END IF;
END
$proactive_schema_contract$;

-- Canonical read watermark is epoch-millisecond bigint, matching the queue RPC.
DO $proactive_read_state_contract$
DECLARE v_type text;
BEGIN
  SELECT data_type INTO v_type
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name='chat_conversation_read_states'
    AND column_name='last_read_at';
  IF v_type IS DISTINCT FROM 'bigint' THEN
    RAISE EXCEPTION 'canonical last_read_at must be bigint epoch milliseconds, got %',v_type;
  END IF;
END
$proactive_read_state_contract$;


DO $proactive_claim_contract$
DECLARE v_claim_def text;
BEGIN
  SELECT pg_get_functiondef(
    'public.claim_proactive_message_jobs(integer,integer)'::regprocedure
  ) INTO v_claim_def;
  IF v_claim_def NOT LIKE '%FOR UPDATE SKIP LOCKED%'
     OR v_claim_def NOT LIKE '%claimed_at%'
     OR v_claim_def NOT LIKE '%attempt_count%'
     OR v_claim_def NOT LIKE '%service_role_required%' THEN
    RAISE EXCEPTION 'atomic proactive worker claim lease is missing required safeguards';
  END IF;
  IF NOT has_function_privilege('service_role',
      'public.claim_proactive_message_jobs(integer,integer)','EXECUTE')
     OR has_function_privilege('authenticated',
      'public.claim_proactive_message_jobs(integer,integer)','EXECUTE')
     OR has_function_privilege('anon',
      'public.claim_proactive_message_jobs(integer,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'claim RPC must be service-role only';
  END IF;
END
$proactive_claim_contract$;


DO $proactive_final_send_contract$
DECLARE
  v_finalize_def text;
  v_insert_guard_def text;
BEGIN
  SELECT pg_get_functiondef(
    'public.finalize_proactive_message_job(uuid)'::regprocedure
  ) INTO v_finalize_def;
  IF v_finalize_def NOT LIKE '%FOR UPDATE OF s%'
     OR v_finalize_def NOT LIKE '%FOR UPDATE%'
     OR v_finalize_def NOT LIKE '%deleted_at IS NOT NULL%'
     OR v_finalize_def NOT LIKE '%archivedAt%'
     OR v_finalize_def NOT LIKE '%account_deletion_requests%'
     OR v_finalize_def NOT LIKE '%unread_proactive_cap%'
     OR v_finalize_def NOT LIKE '%read_without_player_reply%'
     OR v_finalize_def NOT LIKE '%player_active%'
     OR v_finalize_def NOT LIKE '%message_source%'
     OR v_finalize_def NOT LIKE '%status=''sent''%'
     OR v_finalize_def NOT LIKE '%status=''cancelled''%' THEN
    RAISE EXCEPTION 'final-send RPC missing parent lock, revalidation, tagged insert, or atomic state transition';
  END IF;

  SELECT pg_get_functiondef(
    'public.guard_chat_turn_assistant_insert()'::regprocedure
  ) INTO v_insert_guard_def;
  IF v_insert_guard_def NOT LIKE '%proactive_message_job_id%'
     OR v_insert_guard_def NOT LIKE '%proactive_message_jobs%'
     OR v_insert_guard_def NOT LIKE '%generated_content%'
     OR v_insert_guard_def NOT LIKE '%assistant_reply_requires_chat_turn%' THEN
    RAISE EXCEPTION 'assistant insert guard must validate trusted proactive job context and preserve normal paid-turn guard';
  END IF;

  IF NOT has_function_privilege('service_role',
      'public.finalize_proactive_message_job(uuid)','EXECUTE')
     OR has_function_privilege('authenticated',
      'public.finalize_proactive_message_job(uuid)','EXECUTE')
     OR has_function_privilege('anon',
      'public.finalize_proactive_message_job(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'finalize RPC must be service-role only';
  END IF;
END
$proactive_final_send_contract$;

DO $proactive_calendar_contract$
DECLARE
  v_resolver_def text;
BEGIN
  IF pg_catalog.to_regclass('public.proactive_message_event_catalog') IS NULL
     OR pg_catalog.to_regclass('public.proactive_message_event_templates') IS NULL THEN
    RAISE EXCEPTION 'calendar event catalog/template tables are missing';
  END IF;
  SELECT pg_get_functiondef(
    'public.resolve_proactive_calendar_event(date,date)'::regprocedure
  ) INTO v_resolver_def;
  IF v_resolver_def NOT LIKE '%player_birthday%'
     OR v_resolver_def NOT LIKE '%new_year%'
     OR v_resolver_def NOT LIKE '%christmas%'
     OR v_resolver_def NOT LIKE '%taiwan_public_holiday%' THEN
    RAISE EXCEPTION 'calendar resolver must cover birthday, New Year, Christmas and Taiwan holiday';
  END IF;
  IF has_table_privilege('anon','public.proactive_message_event_templates','SELECT')
     OR has_table_privilege('authenticated','public.proactive_message_event_templates','SELECT')
     OR NOT has_table_privilege('service_role','public.proactive_message_event_templates','SELECT') THEN
    RAISE EXCEPTION 'calendar template catalog must remain backend-only';
  END IF;
END
$proactive_calendar_contract$;


DO $proactive_profile_birthday_contract$
DECLARE
  v_profile_resolver text;
BEGIN
  SELECT pg_get_functiondef(
    'public.resolve_proactive_calendar_event_for_user(uuid,date)'::regprocedure
  ) INTO v_profile_resolver;
  IF v_profile_resolver NOT LIKE '%profiles%'
     OR v_profile_resolver NOT LIKE '%birthdate%'
     OR v_profile_resolver NOT LIKE '%resolve_proactive_calendar_event%'
     OR v_profile_resolver NOT LIKE '%service_role_required%' THEN
    RAISE EXCEPTION 'birthday resolver must use canonical profiles.birthdate and remain service-role only';
  END IF;
  IF NOT has_function_privilege('service_role',
      'public.resolve_proactive_calendar_event_for_user(uuid,date)','EXECUTE')
     OR has_function_privilege('authenticated',
      'public.resolve_proactive_calendar_event_for_user(uuid,date)','EXECUTE')
     OR has_function_privilege('anon',
      'public.resolve_proactive_calendar_event_for_user(uuid,date)','EXECUTE') THEN
    RAISE EXCEPTION 'profile birthday resolver ACL must be service-role only';
  END IF;
END
$proactive_profile_birthday_contract$;


DO $proactive_frequency_contract$
DECLARE
  v_frequency_def text;
  v_affection_bands integer;
  v_personality_traits integer;
  v_affection_min integer;
  v_affection_max integer;
BEGIN
  SELECT pg_get_functiondef(
    'public.calculate_proactive_message_min_interval(integer,text[])'::regprocedure
  ) INTO v_frequency_def;
  IF v_frequency_def NOT LIKE '%service_role_required%'
     OR v_frequency_def NOT LIKE '%baseline_interval_hours%'
     OR v_frequency_def NOT LIKE '%interval_multiplier%'
     OR v_frequency_def NOT LIKE '%LEAST%'
     OR v_frequency_def NOT LIKE '%GREATEST%' THEN
    RAISE EXCEPTION 'frequency policy must be server-only, data-driven and bounded';
  END IF;
  SELECT count(*),min(affinity_min),max(affinity_max)
  INTO v_affection_bands,v_affection_min,v_affection_max
  FROM public.proactive_message_affection_frequency WHERE enabled;
  SELECT count(*) INTO v_personality_traits FROM public.proactive_message_personality_frequency WHERE enabled;
  IF v_affection_bands < 7 OR v_affection_min <> -100 OR v_affection_max <> 100
     OR v_personality_traits < 7 THEN
    RAISE EXCEPTION 'default affection/personality frequency rows must cover the full -100..100 range';
  END IF;
  IF has_table_privilege('authenticated','public.proactive_message_affection_frequency','SELECT')
     OR has_table_privilege('anon','public.proactive_message_personality_frequency','SELECT')
     OR NOT has_function_privilege('service_role',
       'public.calculate_proactive_message_min_interval(integer,text[])','EXECUTE')
     OR has_function_privilege('authenticated',
       'public.calculate_proactive_message_min_interval(integer,text[])','EXECUTE') THEN
    RAISE EXCEPTION 'frequency policy must be backend-only';
  END IF;
END
$proactive_frequency_contract$;


-- Behavioral checks for deterministic event resolution and seeded template pools.
DO $proactive_calendar_behavior$
DECLARE
  v_count integer;
BEGIN
  IF public.resolve_proactive_calendar_event(date '2027-01-01',NULL) <> 'new_year'
     OR public.resolve_proactive_calendar_event(date '2027-12-25',NULL) <> 'christmas'
     OR public.resolve_proactive_calendar_event(date '2027-05-12',date '1990-05-12') <> 'player_birthday'
     OR public.resolve_proactive_calendar_event(date '2027-05-13',date '1990-05-12') IS NOT NULL THEN
    RAISE EXCEPTION 'calendar resolver date matching behavior is incorrect';
  END IF;

  IF (SELECT count(*) FROM public.proactive_message_event_templates
      WHERE event_key='new_year' AND active) <> 100
     OR (SELECT count(*) FROM public.proactive_message_event_templates
      WHERE event_key='christmas' AND active) <> 100
     OR (SELECT count(*) FROM public.proactive_message_event_templates
      WHERE event_key='taiwan_public_holiday' AND active) <> 100
     OR (SELECT count(*) FROM public.proactive_message_event_templates
      WHERE event_key='player_birthday' AND active) <> 100 THEN
    RAISE EXCEPTION 'each calendar category must seed exactly 100 active message variants';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.proactive_message_event_templates
  WHERE message_text IS NULL OR btrim(message_text) = '';
  IF v_count <> 0 THEN RAISE EXCEPTION 'calendar template pool contains empty messages'; END IF;
END
$proactive_calendar_behavior$;

-- Exercise frequency calculations as the trusted backend role, not just source-text checks.
DO $proactive_frequency_behavior$
DECLARE
  v_interval interval;
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  v_interval := public.calculate_proactive_message_min_interval(-100,ARRAY['neutral']);
  IF v_interval <> interval '72 hours' THEN
    RAISE EXCEPTION 'negative affinity baseline should be 72h, got %',v_interval;
  END IF;
  v_interval := public.calculate_proactive_message_min_interval(50,ARRAY['neutral']);
  IF v_interval <> interval '36 hours' THEN
    RAISE EXCEPTION 'affinity 40-59 neutral baseline should be 36h, got %',v_interval;
  END IF;
  v_interval := public.calculate_proactive_message_min_interval(50,ARRAY['outgoing_warm']);
  IF v_interval <> interval '24 hours' THEN
    RAISE EXCEPTION 'warm personality multiplier should yield 24h at affinity 50, got %',v_interval;
  END IF;
  v_interval := public.calculate_proactive_message_min_interval(100,ARRAY['clingy_dependent']);
  IF v_interval < interval '6 hours' OR v_interval > interval '168 hours' THEN
    RAISE EXCEPTION 'frequency result escaped safe interval bounds: %',v_interval;
  END IF;
END
$proactive_frequency_behavior$;


-- Exercise every affinity band boundary, including negative affection.
DO $proactive_frequency_band_behavior$
DECLARE
  v_affinity integer;
  v_expected interval;
  v_actual interval;
  v_cases integer[][] := ARRAY[
    ARRAY[-100,72], ARRAY[-1,72], ARRAY[0,72], ARRAY[19,72],
    ARRAY[20,48], ARRAY[39,48], ARRAY[40,36], ARRAY[59,36],
    ARRAY[60,24], ARRAY[79,24], ARRAY[80,18], ARRAY[99,18],
    ARRAY[100,12]
  ];
  v_case integer[];
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  FOREACH v_case SLICE 1 IN ARRAY v_cases LOOP
    v_affinity := v_case[1];
    v_expected := make_interval(hours => v_case[2]);
    v_actual := public.calculate_proactive_message_min_interval(v_affinity,ARRAY['neutral']);
    IF v_actual IS DISTINCT FROM v_expected THEN
      RAISE EXCEPTION 'affinity % expected baseline %, got %',v_affinity,v_expected,v_actual;
    END IF;
  END LOOP;
END
$proactive_frequency_band_behavior$;

-- Personality multipliers must change frequency in the intended direction and remain bounded.
DO $proactive_personality_behavior$
DECLARE
  v_neutral interval;
  v_outgoing interval;
  v_clingy interval;
  v_cool interval;
  v_introverted interval;
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  v_neutral := public.calculate_proactive_message_min_interval(50,ARRAY['neutral']);
  v_outgoing := public.calculate_proactive_message_min_interval(50,ARRAY['outgoing_warm']);
  v_clingy := public.calculate_proactive_message_min_interval(50,ARRAY['clingy_dependent']);
  v_cool := public.calculate_proactive_message_min_interval(50,ARRAY['cool_independent']);
  v_introverted := public.calculate_proactive_message_min_interval(50,ARRAY['slow_warm_introverted']);

  IF v_outgoing >= v_neutral OR v_clingy >= v_neutral
     OR v_cool <= v_neutral OR v_introverted <= v_neutral THEN
    RAISE EXCEPTION 'personality multipliers do not produce expected faster/slower cadence';
  END IF;
  IF v_outgoing < interval '6 hours' OR v_clingy < interval '6 hours'
     OR v_cool > interval '168 hours' OR v_introverted > interval '168 hours' THEN
    RAISE EXCEPTION 'personality cadence escaped configured safety bounds';
  END IF;
END
$proactive_personality_behavior$;


-- End-to-end disposable DB exercise: idempotent enqueue -> claim -> generated -> finalize.
-- This uses real rows and trigger/RPC behavior, not function-definition substring checks.
DO $proactive_queue_lifecycle_behavior$
DECLARE
  v_user_id uuid := gen_random_uuid();
  v_session_id uuid := gen_random_uuid();
  v_scan_session_id uuid := gen_random_uuid();
  v_scan_counts record;
  v_scan_job_count integer;
  v_job_id uuid;
  v_second_job_id uuid;
  v_pending_job_id uuid;
  v_second_proactive_job_id uuid;
  v_second_message_id uuid;
  v_claimed_id uuid;
  v_message_id uuid;
  v_message_count integer;
  v_job_status text;
  v_queue_result jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);

  INSERT INTO auth.users (id,aud,role,email,created_at,updated_at)
  VALUES (v_user_id,'authenticated','authenticated',
    'proactive-contract-' || v_user_id::text || '@example.invalid',
    clock_timestamp(),clock_timestamp());

  INSERT INTO public.chat_sessions
    (id,user_id,character_name,status,character_snapshot,session_data,chat_mode)
  VALUES
    (v_session_id,v_user_id,'Contract Character','active','{}'::jsonb,'{}'::jsonb,'story');

  v_queue_result := public.queue_proactive_message_job(
    v_session_id,'contract-lifecycle-' || v_session_id::text,'template','test_fixture',
    clock_timestamp());
  IF v_queue_result->>'status' IS DISTINCT FROM 'queued'
     OR COALESCE((v_queue_result->>'idempotent')::boolean,true) THEN
    RAISE EXCEPTION 'first queue request must create one queued job: %',v_queue_result;
  END IF;
  v_job_id := (v_queue_result->>'job_id')::uuid;

  v_queue_result := public.queue_proactive_message_job(
    v_session_id,'contract-lifecycle-' || v_session_id::text,'template','test_fixture',
    clock_timestamp());
  IF v_queue_result->>'status' IS DISTINCT FROM 'queued'
     OR v_queue_result->>'idempotent' IS DISTINCT FROM 'true'
     OR (v_queue_result->>'job_id')::uuid IS DISTINCT FROM v_job_id THEN
    RAISE EXCEPTION 'same idempotency key must return original queued job: %',v_queue_result;
  END IF;

  SELECT c.job_id INTO v_claimed_id
  FROM public.claim_proactive_message_jobs(1,600) c
  WHERE c.job_id=v_job_id;
  IF v_claimed_id IS DISTINCT FROM v_job_id THEN
    RAISE EXCEPTION 'queued fixture job was not atomically claimed';
  END IF;

  UPDATE public.proactive_message_jobs
  SET status='generated',generated_content='測試角色主動訊息',
      updated_at=clock_timestamp()
  WHERE id=v_job_id AND status='claimed';
  IF NOT FOUND THEN RAISE EXCEPTION 'claimed job could not transition to generated'; END IF;

  v_message_id := public.finalize_proactive_message_job(v_job_id);
  IF v_message_id IS NULL THEN RAISE EXCEPTION 'eligible generated job should finalize'; END IF;

  SELECT status INTO v_job_status FROM public.proactive_message_jobs WHERE id=v_job_id;
  SELECT count(*) INTO v_message_count FROM public.chat_messages
  WHERE id=v_message_id AND session_id=v_session_id
    AND role='assistant' AND message_source='proactive'
    AND content='測試角色主動訊息' AND deleted_at IS NULL;
  IF v_job_status IS DISTINCT FROM 'sent' OR v_message_count <> 1 THEN
    RAISE EXCEPTION 'finalize must persist exactly one tagged message and mark job sent';
  END IF;

  -- A duplicate finalize must return the persisted message, never insert another.
  v_second_job_id := public.finalize_proactive_message_job(v_job_id);
  IF v_second_job_id IS DISTINCT FROM v_message_id THEN
    RAISE EXCEPTION 'repeat finalize did not return original message id';
  END IF;
  SELECT count(*) INTO v_message_count FROM public.chat_messages
  WHERE session_id=v_session_id AND role='assistant' AND message_source='proactive';
  IF v_message_count <> 1 THEN
    RAISE EXCEPTION 'idempotent finalize duplicated proactive message rows: %',v_message_count;
  END IF;

  -- Expire the first test message so a second proactive message is eligible under cooldown.
  UPDATE public.chat_messages
  SET created_at=clock_timestamp()-interval '4 days'
  WHERE id=v_message_id;

  v_queue_result := public.queue_proactive_message_job(
    v_session_id,'contract-second-proactive-' || v_session_id::text,'template','test_fixture',
    clock_timestamp());
  v_second_proactive_job_id := (v_queue_result->>'job_id')::uuid;
  IF v_queue_result->>'status' IS DISTINCT FROM 'queued' THEN
    RAISE EXCEPTION 'one unread proactive message should still allow a second: %',v_queue_result;
  END IF;

  SELECT c.job_id INTO v_claimed_id
  FROM public.claim_proactive_message_jobs(1,600) c
  WHERE c.job_id=v_second_proactive_job_id;
  IF v_claimed_id IS DISTINCT FROM v_second_proactive_job_id THEN
    RAISE EXCEPTION 'second proactive fixture job was not claimed';
  END IF;
  UPDATE public.proactive_message_jobs
  SET status='generated',generated_content='第二則測試主動訊息'
  WHERE id=v_second_proactive_job_id AND status='claimed';
  v_second_message_id := public.finalize_proactive_message_job(v_second_proactive_job_id);
  IF v_second_message_id IS NULL THEN
    RAISE EXCEPTION 'second proactive message should send after the cooldown window';
  END IF;

  v_queue_result := public.queue_proactive_message_job(
    v_session_id,'contract-third-proactive-' || v_session_id::text,'template','test_fixture',
    clock_timestamp());
  IF v_queue_result->>'status' IS DISTINCT FROM 'suppressed'
     OR v_queue_result->>'reason' IS DISTINCT FROM 'unread_proactive_cap' THEN
    RAISE EXCEPTION 'two unread proactive messages must suppress further jobs: %',v_queue_result;
  END IF;

  -- Reading the latest proactive message without replying pauses new messages.
  UPDATE public.chat_messages
  SET created_at=clock_timestamp()-interval '20 minutes'
  WHERE id=v_second_message_id;
  INSERT INTO public.chat_conversation_read_states
    (user_id,conversation_type,conversation_id,last_read_at)
  VALUES (
    v_user_id,'single',v_session_id,
    (extract(epoch FROM (SELECT created_at FROM public.chat_messages WHERE id=v_second_message_id))*1000)::bigint
  )
  ON CONFLICT (user_id,conversation_type,conversation_id)
  DO UPDATE SET last_read_at=EXCLUDED.last_read_at,updated_at=clock_timestamp();

  v_queue_result := public.queue_proactive_message_job(
    v_session_id,'contract-read-no-reply-' || v_session_id::text,'template','test_fixture',
    clock_timestamp());
  IF v_queue_result->>'status' IS DISTINCT FROM 'suppressed'
     OR v_queue_result->>'reason' IS DISTINCT FROM 'read_without_player_reply' THEN
    RAISE EXCEPTION 'read latest proactive message without player reply must pause: %',v_queue_result;
  END IF;

  -- A subsequent player reply clears the pause; an old timestamp avoids the 15-minute activity gate.
  INSERT INTO public.chat_messages(id,session_id,role,content,created_at)
  VALUES (gen_random_uuid(),v_session_id,'user','我回來了。',clock_timestamp()-interval '16 minutes');

  v_queue_result := public.queue_proactive_message_job(
    v_session_id,'contract-player-replied-' || v_session_id::text,'template','test_fixture',
    clock_timestamp());
  v_pending_job_id := (v_queue_result->>'job_id')::uuid;
  IF v_queue_result->>'status' IS DISTINCT FROM 'queued' THEN
    RAISE EXCEPTION 'player reply should clear read-without-reply pause: %',v_queue_result;
  END IF;

  -- A queued job is cancelled immediately when its parent chat is archived.
  UPDATE public.chat_sessions
  SET session_data = session_data || jsonb_build_object('archived',true)
  WHERE id=v_session_id;

  SELECT status INTO v_job_status
  FROM public.proactive_message_jobs WHERE id=v_pending_job_id;
  IF v_job_status IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'archiving a session must cancel its queued proactive job, got %',v_job_status;
  END IF;

  -- Queue-time behavior: archived metadata and archived status must suppress real inserts.
  v_queue_result := public.queue_proactive_message_job(
    v_session_id,'contract-archived-' || v_session_id::text,'template','test_fixture',
    clock_timestamp());
  IF v_queue_result->>'status' IS DISTINCT FROM 'suppressed'
     OR v_queue_result->>'reason' IS DISTINCT FROM 'session_inactive_or_archived' THEN
    RAISE EXCEPTION 'archived session must suppress queue creation: %',v_queue_result;
  END IF;

  UPDATE public.chat_sessions
  SET session_data = session_data - 'archived', status='archived'
  WHERE id=v_session_id;
  v_queue_result := public.queue_proactive_message_job(
    v_session_id,'contract-inactive-' || v_session_id::text,'template','test_fixture',
    clock_timestamp());
  IF v_queue_result->>'status' IS DISTINCT FROM 'suppressed'
     OR v_queue_result->>'reason' IS DISTINCT FROM 'session_inactive_or_archived' THEN
    RAISE EXCEPTION 'archived-status session must suppress queue creation: %',v_queue_result;
  END IF;

  -- Exercise the actual candidate scanner on an independent active Story session.
  INSERT INTO public.chat_sessions
    (id,user_id,character_name,status,character_snapshot,session_data,chat_mode)
  VALUES
    (v_scan_session_id,v_user_id,'Scan Contract Character','active','{}'::jsonb,'{}'::jsonb,'story');
  INSERT INTO public.story_relationship_states
    (session_id,user_id,character_id,origin_mode,affinity)
  VALUES
    (v_scan_session_id,v_user_id,NULL,'fresh_story',50);

  SELECT * INTO v_scan_counts
  FROM public.scan_and_queue_proactive_calendar_jobs(200,date '2027-05-14');
  IF v_scan_counts.scanned < 1 OR v_scan_counts.queued <> 1 THEN
    RAISE EXCEPTION 'candidate scanner should queue one eligible routine/calendar template job: %',row_to_json(v_scan_counts);
  END IF;

  SELECT count(*) INTO v_scan_job_count
  FROM public.proactive_message_jobs
  WHERE session_id=v_scan_session_id AND status='queued';
  IF v_scan_job_count <> 1 THEN
    RAISE EXCEPTION 'candidate scanner must create exactly one queued job, got %',v_scan_job_count;
  END IF;

  PERFORM public.scan_and_queue_proactive_calendar_jobs(200,date '2027-05-14');
  SELECT count(*) INTO v_scan_job_count
  FROM public.proactive_message_jobs
  WHERE session_id=v_scan_session_id;
  IF v_scan_job_count <> 1 THEN
    RAISE EXCEPTION 'repeated candidate scan must not duplicate daily/window jobs, got %',v_scan_job_count;
  END IF;

  DELETE FROM public.chat_sessions WHERE id IN (v_session_id,v_scan_session_id);
  DELETE FROM auth.users WHERE id=v_user_id;
END
$proactive_queue_lifecycle_behavior$;


-- Candidate scan is bounded, service-only, calendar-driven, and template-only.
DO $proactive_candidate_scan_contract$
DECLARE
  v_scan_def text;
BEGIN
  SELECT pg_get_functiondef(
    'public.scan_and_queue_proactive_calendar_jobs(integer,date)'::regprocedure
  ) INTO v_scan_def;

  IF v_scan_def NOT LIKE '%resolve_proactive_calendar_event_for_user%'
     OR v_scan_def NOT LIKE '%calculate_proactive_message_min_interval%'
     OR v_scan_def NOT LIKE '%queue_proactive_message_job%'
     OR v_scan_def NOT LIKE '%ORDER BY random()%'
     OR v_scan_def NOT LIKE '%Asia/Taipei%' THEN
    RAISE EXCEPTION 'candidate scan must resolve Taiwan calendar events, apply cooldown, choose curated templates, and enqueue through guarded RPC';
  END IF;

  IF NOT has_function_privilege('service_role',
       'public.scan_and_queue_proactive_calendar_jobs(integer,date)','EXECUTE')
     OR has_function_privilege('authenticated',
       'public.scan_and_queue_proactive_calendar_jobs(integer,date)','EXECUTE')
     OR has_function_privilege('anon',
       'public.scan_and_queue_proactive_calendar_jobs(integer,date)','EXECUTE') THEN
    RAISE EXCEPTION 'candidate scan must remain service-role only';
  END IF;
END
$proactive_candidate_scan_contract$;


DO $proactive_finalizer_cooldown_contract$
DECLARE
  v_finalize_def text;
BEGIN
  SELECT pg_get_functiondef(
    'public.finalize_proactive_message_job(uuid)'::regprocedure
  ) INTO v_finalize_def;
  IF v_finalize_def NOT LIKE '%proactive_cooldown%'
     OR v_finalize_def NOT LIKE '%story_relationship_states%'
     OR v_finalize_def NOT LIKE '%calculate_proactive_message_min_interval%' THEN
    RAISE EXCEPTION 'finalizer must recheck canonical Story affinity cooldown under parent lock before inserting';
  END IF;
END
$proactive_finalizer_cooldown_contract$;


DO $proactive_routine_template_behavior$
DECLARE
  v_count integer;
  v_scan_def text;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.proactive_message_event_templates
  WHERE event_key='relationship_checkin' AND active;
  IF v_count <> 100 THEN
    RAISE EXCEPTION 'routine relationship check-in pool must contain exactly 100 active variants, got %',v_count;
  END IF;

  SELECT pg_get_functiondef(
    'public.scan_and_queue_proactive_calendar_jobs(integer,date)'::regprocedure
  ) INTO v_scan_def;
  IF v_scan_def NOT LIKE '%relationship_checkin%'
     OR v_scan_def NOT LIKE '%routine:%'
     OR v_scan_def NOT LIKE '%extract(epoch FROM v_min_interval)%' THEN
    RAISE EXCEPTION 'routine scan must use cooldown-window idempotency and routine template fallback';
  END IF;
END
$proactive_routine_template_behavior$;


DO $proactive_scheduler_contract$
DECLARE
  v_scheduler_def text;
BEGIN
  SELECT pg_get_functiondef(
    'public.schedule_proactive_message_worker(boolean)'::regprocedure
  ) INTO v_scheduler_def;
  IF v_scheduler_def NOT LIKE '%p_enabled%'
     OR v_scheduler_def NOT LIKE '%vault.decrypted_secrets%'
     OR v_scheduler_def NOT LIKE '%proactive-message-worker%'
     OR v_scheduler_def NOT LIKE '%poyozz_proactive_send_enabled%'
     OR v_scheduler_def NOT LIKE '%*/30 * * * *%' THEN
    RAISE EXCEPTION 'proactive scheduler must be opt-in and resolve credentials from Vault at runtime';
  END IF;
  IF NOT has_function_privilege('service_role',
       'public.schedule_proactive_message_worker(boolean)','EXECUTE')
     OR has_function_privilege('authenticated',
       'public.schedule_proactive_message_worker(boolean)','EXECUTE')
     OR has_function_privilege('anon',
       'public.schedule_proactive_message_worker(boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'proactive scheduler must be service-role only';
  END IF;
END
$proactive_scheduler_contract$;


DO $proactive_archive_claim_contract$
DECLARE
  v_claim_def text;
  v_trigger_count integer;
BEGIN
  SELECT pg_get_functiondef(
    'public.claim_proactive_message_jobs(integer,integer)'::regprocedure
  ) INTO v_claim_def;
  IF v_claim_def NOT LIKE '%chat_sessions%'
     OR v_claim_def NOT LIKE '%archivedAt%'
     OR v_claim_def NOT LIKE '%account_deletion_requests%' THEN
    RAISE EXCEPTION 'claim RPC must exclude archived/deleted/ineligible parent sessions from retries';
  END IF;

  SELECT count(*) INTO v_trigger_count
  FROM pg_trigger
  WHERE tgrelid='public.chat_sessions'::regclass
    AND tgname='cancel_proactive_message_jobs_for_inactive_session'
    AND NOT tgisinternal;
  IF v_trigger_count <> 1 THEN
    RAISE EXCEPTION 'chat session lifecycle must have one proactive job cancellation trigger';
  END IF;
END
$proactive_archive_claim_contract$;


DO $proactive_personality_contract$
DECLARE
  v_normalizer_def text;
  v_scan_def text;
  v_finalize_def text;
BEGIN
  SELECT pg_get_functiondef(
    'public.proactive_personality_trait_keys(jsonb)'::regprocedure
  ) INTO v_normalizer_def;
  IF v_normalizer_def NOT LIKE '%outgoing_warm%'
     OR v_normalizer_def NOT LIKE '%clingy_dependent%'
     OR v_normalizer_def NOT LIKE '%tsundere%'
     OR v_normalizer_def NOT LIKE '%slow_warm_introverted%'
     OR v_normalizer_def NOT LIKE '%cool_independent%'
     OR v_normalizer_def NOT LIKE '%romantic_sentimental%'
     OR v_normalizer_def NOT LIKE '%neutral%' THEN
    RAISE EXCEPTION 'private personality normalizer must support all configured trait families and neutral fallback';
  END IF;

  SELECT pg_get_functiondef(
    'public.scan_and_queue_proactive_calendar_jobs(integer,date)'::regprocedure
  ) INTO v_scan_def;
  SELECT pg_get_functiondef(
    'public.finalize_proactive_message_job(uuid)'::regprocedure
  ) INTO v_finalize_def;
  IF v_scan_def NOT LIKE '%character_private_info%'
     OR v_scan_def NOT LIKE '%personality_profile%'
     OR v_scan_def NOT LIKE '%proactive_personality_trait_keys%'
     OR v_finalize_def NOT LIKE '%character_private_info%'
     OR v_finalize_def NOT LIKE '%personality_profile%'
     OR v_finalize_def NOT LIKE '%proactive_personality_trait_keys%' THEN
    RAISE EXCEPTION 'candidate scan and finalizer must use server-side private personality profile for cadence';
  END IF;
END
$proactive_personality_contract$;


DO $proactive_routine_catalog_contract$
DECLARE
  v_recurrence text;
BEGIN
  SELECT recurrence INTO v_recurrence
  FROM public.proactive_message_event_catalog
  WHERE event_key='relationship_checkin';
  IF v_recurrence IS DISTINCT FROM 'system_interval' THEN
    RAISE EXCEPTION 'routine relationship check-in must use system_interval recurrence';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.proactive_message_event_catalog'::regclass
      AND conname='proactive_message_event_catalog_schedule_check'
  ) THEN
    RAISE EXCEPTION 'routine event catalog date constraint is missing';
  END IF;
END
$proactive_routine_catalog_contract$;
