-- Rollback-only contract test for the rolling per-player and global roleplay circuits.
BEGIN;

INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
VALUES ('99999999-9999-4999-8999-999999999998', 'rolling-circuit-test@example.invalid', '{}'::jsonb, '{}'::jsonb);

SELECT public.record_roleplay_generation_failure('99999999-9999-4999-8999-999999999998'::uuid, 'provider_timeout');
SELECT public.record_roleplay_generation_failure('99999999-9999-4999-8999-999999999998'::uuid, 'provider_503');
DO $first_two$
DECLARE n integer; cooldown timestamptz;
BEGIN
  SELECT cardinality(failure_timestamps), cooldown_until INTO n, cooldown
  FROM public.roleplay_generation_guard
  WHERE user_id = '99999999-9999-4999-8999-999999999998'::uuid;
  IF n <> 2 OR cooldown IS NOT NULL THEN
    RAISE EXCEPTION 'first two failures must not trigger player cooldown: count %, cooldown %', n, cooldown;
  END IF;
END
$first_two$;

SELECT public.record_roleplay_generation_failure('99999999-9999-4999-8999-999999999998'::uuid, 'provider_timeout');
DO $third$
DECLARE n integer; cooldown timestamptz;
BEGIN
  SELECT cardinality(failure_timestamps), cooldown_until INTO n, cooldown
  FROM public.roleplay_generation_guard
  WHERE user_id = '99999999-9999-4999-8999-999999999998'::uuid;
  IF n <> 3 OR cooldown <= clock_timestamp()
     OR cooldown > clock_timestamp() + interval '10 minutes 2 seconds' THEN
    RAISE EXCEPTION 'third failure in 30m must trigger 10m cooldown: count %, cooldown %', n, cooldown;
  END IF;
  BEGIN
    PERFORM public.assert_roleplay_generation_allowed('99999999-9999-4999-8999-999999999998'::uuid);
    RAISE EXCEPTION 'expected rolling per-player cooldown';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM NOT LIKE 'roleplay_generation_cooldown:%' THEN RAISE; END IF;
  END;
END
$third$;

UPDATE public.roleplay_generation_guard
SET consecutive_failures = 0, cooldown_until = NULL
WHERE user_id = '99999999-9999-4999-8999-999999999998'::uuid;
SELECT public.record_roleplay_generation_failure('99999999-9999-4999-8999-999999999998'::uuid, 'provider_timeout');
DO $fourth$
DECLARE n integer; cooldown timestamptz;
BEGIN
  SELECT cardinality(failure_timestamps), cooldown_until INTO n, cooldown
  FROM public.roleplay_generation_guard
  WHERE user_id = '99999999-9999-4999-8999-999999999998'::uuid;
  IF n <> 3 OR cooldown <= clock_timestamp() THEN
    RAISE EXCEPTION 'successful turn must not erase the three-event rolling 30m window: count %, cooldown %', n, cooldown;
  END IF;
END
$fourth$;

DO $classification$
BEGIN
  IF NOT public.is_roleplay_provider_failure('provider_timeout')
     OR NOT public.is_roleplay_provider_failure('provider_http_503')
     OR NOT public.is_roleplay_provider_failure('provider_http_408')
     OR NOT public.is_roleplay_provider_failure('provider_http_429')
     OR NOT public.is_roleplay_provider_failure('provider_http_500')
     OR NOT public.is_roleplay_provider_failure('provider_http_503')
     OR NOT public.is_roleplay_provider_failure('invalid_encounter_envelope')
     OR public.is_roleplay_provider_failure('provider_http_400')
     OR public.is_roleplay_provider_failure('provider_http_401')
     OR public.is_roleplay_provider_failure('provider_http_499')
     OR public.is_roleplay_provider_failure('provider_content_rejected')
     OR public.is_roleplay_provider_failure('provider_request_rejected')
     OR public.is_roleplay_provider_failure('private_context_output_blocked') THEN
    RAISE EXCEPTION 'failure classification must exclude user/content/privacy rejections';
  END IF;
END
$classification$;


-- Idempotent incident identity: duplicate callbacks/refund transitions count once.
INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
VALUES ('99999999-9999-4999-8999-999999999997', 'rolling-idempotency-test@example.invalid', '{}'::jsonb, '{}'::jsonb);
SELECT public.record_roleplay_generation_failure_once(
  '99999999-9999-4999-8999-999999999997'::uuid,
  'provider_timeout',
  '88888888-8888-4888-8888-888888888888'::uuid
);
SELECT public.record_roleplay_generation_failure_once(
  '99999999-9999-4999-8999-999999999997'::uuid,
  'provider_timeout',
  '88888888-8888-4888-8888-888888888888'::uuid
);
DO $idempotency$
DECLARE n integer; event_count integer;
BEGIN
  SELECT cardinality(failure_timestamps) INTO n
  FROM public.roleplay_generation_guard
  WHERE user_id = '99999999-9999-4999-8999-999999999997'::uuid;
  SELECT count(*) INTO event_count
  FROM public.roleplay_generation_failure_events
  WHERE turn_id = '88888888-8888-4888-8888-888888888888'::uuid;
  IF n <> 1 OR event_count <> 1 THEN
    RAISE EXCEPTION 'duplicate provider incident must be counted exactly once: timestamps %, events %', n, event_count;
  END IF;
END
$idempotency$;

ROLLBACK;
