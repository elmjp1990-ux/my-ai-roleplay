-- Rollback-only behavior checks for the shared Story single/group retry guard.
BEGIN;

INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
VALUES (
  '99999999-9999-4999-8999-999999999999',
  'retry-circuit-test@example.invalid',
  '{}'::jsonb,
  '{}'::jsonb
);

SELECT public.record_roleplay_generation_failure(
  '99999999-9999-4999-8999-999999999999'::uuid, 'invalid_story_envelope'
);
SELECT public.record_roleplay_generation_failure(
  '99999999-9999-4999-8999-999999999999'::uuid, 'provider_timeout'
);
SELECT public.record_roleplay_generation_failure(
  '99999999-9999-4999-8999-999999999999'::uuid, 'provider_timeout'
);

DO $test$
DECLARE
  v_failure_count integer;
BEGIN
  SELECT consecutive_failures INTO v_failure_count
  FROM public.roleplay_generation_guard
  WHERE user_id = '99999999-9999-4999-8999-999999999999'::uuid
    AND cooldown_until > clock_timestamp();

  IF v_failure_count IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'third confirmed provider failure in 30m must start 10m cooldown; got %', v_failure_count;
  END IF;

  BEGIN
    PERFORM public.assert_roleplay_generation_allowed(
      '99999999-9999-4999-8999-999999999999'::uuid
    );
    RAISE EXCEPTION 'expected player cooldown rejection';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM NOT LIKE 'roleplay_generation_cooldown:%' THEN RAISE; END IF;
  END;

  IF public.is_roleplay_provider_failure('provider_content_rejected')
     OR public.is_roleplay_provider_failure('provider_request_rejected')
     OR public.is_roleplay_provider_failure('private_context_output_blocked') THEN
    RAISE EXCEPTION 'user-content/privacy rejections must not count as provider outages';
  END IF;

  IF NOT public.is_roleplay_provider_failure('invalid_story_envelope')
     OR NOT public.is_roleplay_provider_failure('invalid_group_turn_envelope')
     OR NOT public.is_roleplay_provider_failure('provider_timeout') THEN
    RAISE EXCEPTION 'confirmed provider/envelope failures must be counted';
  END IF;
END
$test$;

SELECT public.record_roleplay_generation_failure(
  '99999999-9999-4999-8999-999999999999'::uuid, 'invalid_group_turn_envelope'
);
SELECT public.record_roleplay_generation_failure(
  '99999999-9999-4999-8999-999999999999'::uuid, 'provider_timeout'
);
SELECT public.record_roleplay_generation_failure(
  '99999999-9999-4999-8999-999999999999'::uuid, 'provider_timeout'
);

DO $circuit_test$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.roleplay_provider_circuit
    WHERE singleton = true AND failure_count >= 5
      AND open_until > clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'five provider failures in 60s must open global circuit';
  END IF;

  BEGIN
    PERFORM public.assert_roleplay_generation_allowed(
      '99999999-9999-4999-8999-999999999999'::uuid
    );
    RAISE EXCEPTION 'expected global provider circuit rejection';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM NOT LIKE 'roleplay_provider_circuit_open:%' THEN RAISE; END IF;
  END;

  IF (
    SELECT count(*) FROM pg_trigger
    WHERE tgname IN (
      'guard_single_roleplay_generation_reservation',
      'guard_group_roleplay_generation_reservation',
      'track_single_roleplay_generation_outcome',
      'track_group_roleplay_generation_outcome'
    ) AND NOT tgisinternal
  ) <> 4 THEN
    RAISE EXCEPTION 'single/group reservation and outcome triggers are incomplete';
  END IF;
END
$circuit_test$;

ROLLBACK;
