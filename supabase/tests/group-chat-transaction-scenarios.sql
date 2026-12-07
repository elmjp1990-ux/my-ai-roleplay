-- Executes against the disposable PostgreSQL service used by GitHub Actions.
\set ON_ERROR_STOP on

INSERT INTO auth.users(id) VALUES
 ('10000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000002'),
 ('10000000-0000-4000-8000-000000000003'),
 ('10000000-0000-4000-8000-000000000004'),
 ('10000000-0000-4000-8000-000000000005'),
 ('10000000-0000-4000-8000-000000000006'),
 ('10000000-0000-4000-8000-000000000007');

INSERT INTO public.wallet_accounts(user_id,silver_coins,diamonds) VALUES
 ('10000000-0000-4000-8000-000000000001',4,5),
 ('10000000-0000-4000-8000-000000000002',10,0),
 ('10000000-0000-4000-8000-000000000003',10,0),
 ('10000000-0000-4000-8000-000000000004',2,0),
 ('10000000-0000-4000-8000-000000000005',5,0),
 ('10000000-0000-4000-8000-000000000006',10,0),
 ('10000000-0000-4000-8000-000000000007',10,0);

INSERT INTO public.chat_groups(id,owner_id,name) VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','complete'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','timeout'),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','deleted'),
 ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004','insufficient'),
 ('20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000005','race-a'),
 ('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000005','race-b'),
 ('20000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000006','idempotent'),
 ('20000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000007','completion-race');

INSERT INTO public.chat_group_members(group_id,character_id,position,character_snapshot) VALUES
 ('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',1,'{"id":"30000000-0000-4000-8000-000000000001","name":"A"}'),
 ('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002',2,'{"id":"30000000-0000-4000-8000-000000000002","name":"B"}'),
 ('20000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000003',1,'{"id":"30000000-0000-4000-8000-000000000003","name":"C"}'),
 ('20000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000004',1,'{"id":"30000000-0000-4000-8000-000000000004","name":"D"}'),
 ('20000000-0000-4000-8000-000000000004','30000000-0000-4000-8000-000000000005',1,'{"id":"30000000-0000-4000-8000-000000000005","name":"E"}'),
 ('20000000-0000-4000-8000-000000000005','30000000-0000-4000-8000-000000000006',1,'{"id":"30000000-0000-4000-8000-000000000006","name":"F"}'),
 ('20000000-0000-4000-8000-000000000006','30000000-0000-4000-8000-000000000007',1,'{"id":"30000000-0000-4000-8000-000000000007","name":"G"}'),
 ('20000000-0000-4000-8000-000000000007','30000000-0000-4000-8000-000000000008',1,'{"id":"30000000-0000-4000-8000-000000000008","name":"H"}'),
 ('20000000-0000-4000-8000-000000000008','30000000-0000-4000-8000-000000000009',1,'{"id":"30000000-0000-4000-8000-000000000009","name":"I"}');

SET ROLE service_role;
DO $$
DECLARE r record; v_turn uuid; v_count integer; v_balance public.wallet_accounts%rowtype; v_phone jsonb; v_suggestions jsonb;
BEGIN
  -- 2 members cost 6; consume 4 silver first and 2 diamonds second.
  SELECT * INTO r FROM public.reserve_group_chat_turn(
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'complete this turn'
  );
  IF r.cost <> 6 OR r.silver_charged <> 4 OR r.diamonds_charged <> 2 THEN
    RAISE EXCEPTION 'silver-first reservation mismatch: %', row_to_json(r);
  END IF;
  v_turn := r.turn_id;
  SELECT * INTO r FROM public.reserve_group_chat_turn(
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'complete this turn'
  );
  IF r.turn_id <> v_turn OR r.is_new OR r.cost <> 6 THEN
    RAISE EXCEPTION 'idempotent replay created a new turn';
  END IF;
  SELECT count(*) INTO v_count FROM public.wallet_transactions
  WHERE reference_id = v_turn::text AND biz_type = 'group_chat_turn_charge';
  IF v_count <> 2 THEN RAISE EXCEPTION 'duplicate charge ledger rows: %', v_count; END IF;

  IF public.complete_group_chat_turn(
    '10000000-0000-4000-8000-000000000001', v_turn,
    '[{"speaker_id":"30000000-0000-4000-8000-000000000001","content":"completed reply"}]'::jsonb,
    '[{"character_id":"30000000-0000-4000-8000-000000000001","notifications":[{"title":"最新訊息","body":"客戶確認會議時間。"}]},{"character_id":"30000000-0000-4000-8000-000000000002","notifications":[{"title":"待辦事項","body":"目前沒有待辦事項"}]}]'::jsonb,
    '["我想先了解這次安排背後的原因，再一起確認接下來最重要的步驟。","如果你願意，我們可以先把目前的疑問整理清楚，再決定下一步怎麼做。","我想陪你一起處理眼前的事情，也想知道你最在意的是哪個部分，可以嗎？"]'::jsonb
  ) <> 'completed' THEN RAISE EXCEPTION 'completion did not settle'; END IF;
  SELECT suggested_replies INTO v_suggestions FROM public.chat_group_turns WHERE id = v_turn;
  IF v_suggestions <> '["我想先了解這次安排背後的原因，再一起確認接下來最重要的步驟。","如果你願意，我們可以先把目前的疑問整理清楚，再決定下一步怎麼做。","我想陪你一起處理眼前的事情，也想知道你最在意的是哪個部分，可以嗎？"]'::jsonb THEN
    RAISE EXCEPTION 'group suggestions were not committed atomically with the turn: %', v_suggestions;
  END IF;
  SELECT phone_notifications INTO v_phone FROM public.chat_group_members
  WHERE group_id='20000000-0000-4000-8000-000000000001' AND character_id='30000000-0000-4000-8000-000000000001';
  IF v_phone->0->>'title' <> '最新訊息' OR v_phone->0->>'body' <> '客戶確認會議時間。' THEN
    RAISE EXCEPTION 'group character phone state was not saved with the turn: %', v_phone;
  END IF;
  UPDATE public.chat_groups SET story_time='2026-11-16 19:30',story_location='蘇清雅的辦公室'
  WHERE id='20000000-0000-4000-8000-000000000001';
  IF NOT EXISTS (SELECT 1 FROM public.chat_groups WHERE id='20000000-0000-4000-8000-000000000001'
    AND story_time='2026-11-16 19:30' AND story_location='蘇清雅的辦公室') THEN
    RAISE EXCEPTION 'group story-world time/location did not persist';
  END IF;
  BEGIN
    PERFORM * FROM public.refund_group_chat_turn(
      '10000000-0000-4000-8000-000000000001',v_turn,'should_not_refund'
    );
    RAISE EXCEPTION 'settled turn was incorrectly refunded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'completed_group_turn_cannot_be_refunded%' THEN RAISE; END IF;
  END;

  -- Expired processing turn: watchdog restores the exact reserved currencies.
  SELECT * INTO r FROM public.reserve_group_chat_turn(
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    '40000000-0000-4000-8000-000000000002',
    'timeout this turn'
  );
  v_turn := r.turn_id;
  UPDATE public.chat_group_turns
  SET processing_started_at = clock_timestamp() - interval '60 seconds'
  WHERE id = v_turn;
  IF public.run_group_chat_turn_watchdog(100) <> 1 THEN
    RAISE EXCEPTION 'watchdog did not refund the overdue turn';
  END IF;
  SELECT * INTO v_balance FROM public.wallet_accounts
  WHERE user_id = '10000000-0000-4000-8000-000000000002';
  IF v_balance.silver_coins <> 10 OR v_balance.diamonds <> 0 THEN
    RAISE EXCEPTION 'watchdog did not restore exact wallet balances';
  END IF;
  IF (SELECT status FROM public.chat_group_turn_charges WHERE group_turn_id = v_turn) <> 'refunded'
    OR (SELECT status FROM public.chat_group_turns WHERE id = v_turn) <> 'failed' THEN
    RAISE EXCEPTION 'watchdog did not persist terminal refund states';
  END IF;
  IF EXISTS (SELECT 1 FROM public.chat_group_messages WHERE turn_id = v_turn) THEN
    RAISE EXCEPTION 'refunded turn retained player/AI messages';
  END IF;
  PERFORM * FROM public.expire_group_chat_turn(
    '10000000-0000-4000-8000-000000000002',v_turn
  );
  SELECT count(*) INTO v_count FROM public.wallet_transactions
  WHERE reference_id = v_turn::text AND biz_type = 'group_chat_turn_refund';
  IF v_count <> 1 THEN RAISE EXCEPTION 'refund was not idempotent: %', v_count; END IF;

  -- Replaying the old request key must return its refunded terminal state;
  -- a fresh key after reload may create a new, separately charged turn.
  SELECT * INTO r FROM public.reserve_group_chat_turn(
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    '40000000-0000-4000-8000-000000000002',
    'timeout this turn'
  );
  IF r.turn_id <> v_turn OR r.is_new OR r.turn_status <> 'failed' OR r.charge_status <> 'refunded' THEN
    RAISE EXCEPTION 'retry of the timed-out request did not recover its refunded state';
  END IF;
  SELECT * INTO r FROM public.reserve_group_chat_turn(
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    '40000000-0000-4000-8000-000000000009',
    'fresh request after reload'
  );
  IF r.turn_id = v_turn OR NOT r.is_new OR r.turn_status <> 'processing' THEN
    RAISE EXCEPTION 'fresh request after timeout did not create a new processing turn';
  END IF;
  v_turn := r.turn_id;
  SELECT * INTO v_balance FROM public.wallet_accounts
  WHERE user_id = '10000000-0000-4000-8000-000000000002';
  IF v_balance.silver_coins <> 7 OR v_balance.diamonds <> 0 THEN
    RAISE EXCEPTION 'fresh post-timeout request did not charge exactly once';
  END IF;

  -- An 800+ character speech must still complete when the model only returns
  -- one valid suggestion and there is no previous set to fill the other slots.
  IF public.complete_group_chat_turn(
    '10000000-0000-4000-8000-000000000002', v_turn,
    jsonb_build_array(jsonb_build_object(
      'speaker_id','30000000-0000-4000-8000-000000000003',
      'content',repeat('角色動作與對白交錯。',90)
    )),
    '[{"character_id":"30000000-0000-4000-8000-000000000003","notifications":[]}]'::jsonb,
    '["我想先確認你現在最在意的事情，再決定接下來要怎麼安排今天的時間。"]'::jsonb
  ) <> 'completed' THEN RAISE EXCEPTION 'valid long speech was blocked by partial suggestions'; END IF;
  IF (SELECT jsonb_array_length(suggested_replies) FROM public.chat_group_turns WHERE id=v_turn) <> 1
    OR (SELECT max(char_length(replace(content,'。',''))) FROM public.chat_group_messages WHERE turn_id=v_turn AND deleted_at IS NULL) < 800 THEN
    RAISE EXCEPTION 'partial suggestion completion did not preserve the long speech and available choice';
  END IF;

  -- Zero usable suggestions must also be non-fatal to the main AI reply.
  SELECT * INTO r FROM public.reserve_group_chat_turn(
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    '40000000-0000-4000-8000-000000000010',
    'complete without suggestions'
  );
  v_turn := r.turn_id;
  IF public.complete_group_chat_turn(
    '10000000-0000-4000-8000-000000000002', v_turn,
    jsonb_build_array(jsonb_build_object(
      'speaker_id','30000000-0000-4000-8000-000000000003',
      'content',repeat('角色動作與對白交錯。',90)
    )),
    '[{"character_id":"30000000-0000-4000-8000-000000000003","notifications":[]}]'::jsonb
  ) <> 'completed' THEN RAISE EXCEPTION 'valid long speech was blocked by missing suggestions'; END IF;
  IF (SELECT jsonb_array_length(suggested_replies) FROM public.chat_group_turns WHERE id=v_turn) <> 0
    OR (SELECT max(char_length(replace(content,'。',''))) FROM public.chat_group_messages WHERE turn_id=v_turn AND deleted_at IS NULL) < 800 THEN
    RAISE EXCEPTION 'missing-suggestion completion did not preserve the long speech';
  END IF;

  -- A soft-deleted group must still allow a previously reserved refund.
  SELECT * INTO r FROM public.reserve_group_chat_turn(
    '10000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000003',
    '40000000-0000-4000-8000-000000000003',
    'deleted during generation'
  );
  v_turn := r.turn_id;
  UPDATE public.chat_groups SET deleted_at = now()
  WHERE id = '20000000-0000-4000-8000-000000000003';
  UPDATE public.chat_group_turns SET processing_started_at = clock_timestamp() - interval '60 seconds'
  WHERE id = v_turn;
  SELECT * INTO r FROM public.expire_group_chat_turn(
    '10000000-0000-4000-8000-000000000003',v_turn
  );
  IF r.status <> 'refunded' THEN RAISE EXCEPTION 'soft-deleted group turn did not refund'; END IF;

  -- Insufficient funds must leave wallet and ledger untouched.
  BEGIN
    PERFORM * FROM public.reserve_group_chat_turn(
      '10000000-0000-4000-8000-000000000004',
      '20000000-0000-4000-8000-000000000004',
      '40000000-0000-4000-8000-000000000004',
      'cannot afford this turn'
    );
    RAISE EXCEPTION 'insufficient balance was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'group_insufficient_funds:%' THEN RAISE; END IF;
  END;
  SELECT * INTO v_balance FROM public.wallet_accounts
  WHERE user_id = '10000000-0000-4000-8000-000000000004';
  IF v_balance.silver_coins <> 2 OR v_balance.diamonds <> 0 THEN
    RAISE EXCEPTION 'insufficient-funds attempt partially charged wallet';
  END IF;
  IF EXISTS (SELECT 1 FROM public.chat_group_turns WHERE group_id = '20000000-0000-4000-8000-000000000004') THEN
    RAISE EXCEPTION 'insufficient-funds attempt created a turn';
  END IF;
END
$$;
RESET ROLE;

-- The group opening limit is enforced by the chat_group_scenes data constraint.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$
DECLARE v_group uuid;
BEGIN
  INSERT INTO public.chat_groups(owner_id,name)
  VALUES ('10000000-0000-4000-8000-000000000001','opening-limit-test')
  RETURNING id INTO v_group;
  BEGIN
    INSERT INTO public.chat_group_scenes(group_id,name,description,position)
    VALUES (v_group,'初始相遇',repeat('x',1001),1);
    RAISE EXCEPTION 'group opening over 1000 characters was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  INSERT INTO public.chat_group_scenes(group_id,name,description,position)
  VALUES (v_group,'初始相遇',repeat('x',1000),1);
  IF NOT EXISTS (
    SELECT 1 FROM public.chat_group_scenes
    WHERE group_id=v_group AND char_length(description)=1000
  ) THEN RAISE EXCEPTION '1000-character group opening was not accepted'; END IF;
END
$$;
RESET ROLE;


-- Scheduler must be installed exactly once by the migration
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM cron.job
  WHERE jobname = 'poyozz-group-chat-turn-watchdog';
  IF n <> 1 THEN RAISE EXCEPTION 'expected exactly one watchdog cron job, found %', n; END IF;
END
$$;
