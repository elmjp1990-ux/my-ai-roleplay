-- Replace consecutive-failure throttling with a true rolling 30-minute window.
-- The third confirmed provider failure in that window pauses new roleplay generation
-- for 10 minutes. Successful turns do not erase recent failures from the window.
ALTER TABLE public.roleplay_generation_guard
  ADD COLUMN IF NOT EXISTS failure_timestamps timestamptz[] NOT NULL DEFAULT '{}'::timestamptz[];

CREATE OR REPLACE FUNCTION public.is_roleplay_provider_failure(p_failure_code text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT (
      COALESCE(p_failure_code, '') LIKE 'provider\_%' ESCAPE '\'
      AND p_failure_code NOT IN ('provider_content_rejected', 'provider_request_rejected')
      AND CASE
        WHEN p_failure_code LIKE 'provider_http_%'
          AND length(p_failure_code) = 17
          AND substring(p_failure_code from 15 for 3) ~ '^[0-9][0-9][0-9]
    OR p_failure_code IN ('empty_output', 'invalid_story_envelope', 'invalid_group_turn_envelope')
    OR p_failure_code LIKE 'invalid\_%\_envelope' ESCAPE '\';
$function$;

REVOKE ALL ON FUNCTION public.is_roleplay_provider_failure(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_roleplay_provider_failure(text) TO service_role;
CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure(
  p_user_id uuid,
  p_failure_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_failure_times timestamptz[];
  v_failures integer;
  v_window_started timestamptz;
  v_global_count integer;
BEGIN
  IF p_user_id IS NULL OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_guard(user_id)
  VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(g.failure_timestamps, '{}'::timestamptz[])
  INTO v_failure_times
  FROM public.roleplay_generation_guard g
  WHERE g.user_id = p_user_id
  FOR UPDATE;

  v_failure_times := array_append(v_failure_times, v_now);
  SELECT COALESCE(array_agg(failed_at ORDER BY failed_at), '{}'::timestamptz[])
  INTO v_failure_times
  FROM unnest(v_failure_times) AS t(failed_at)
  WHERE failed_at > v_now - interval '30 minutes';
  IF cardinality(v_failure_times) > 3 THEN
    v_failure_times := v_failure_times[array_length(v_failure_times, 1) - 2:array_length(v_failure_times, 1)];
  END IF;
  v_failures := cardinality(v_failure_times);

  UPDATE public.roleplay_generation_guard g
  SET failure_timestamps = v_failure_times,
      consecutive_failures = v_failures,
      last_failure_at = v_now,
      cooldown_until = CASE
        WHEN v_failures >= 3 THEN v_now + interval '10 minutes'
        WHEN g.cooldown_until > v_now THEN g.cooldown_until
        ELSE NULL
      END,
      updated_at = v_now
  WHERE g.user_id = p_user_id;

  INSERT INTO public.roleplay_provider_circuit(singleton)
  VALUES (true) ON CONFLICT (singleton) DO NOTHING;

  SELECT c.failure_window_started_at INTO v_window_started
  FROM public.roleplay_provider_circuit c
  WHERE c.singleton = true
  FOR UPDATE;

  IF v_window_started IS NULL OR v_window_started < v_now - interval '60 seconds' THEN
    UPDATE public.roleplay_provider_circuit
    SET failure_window_started_at = v_now,
        failure_count = 1,
        open_until = NULL,
        updated_at = v_now
    WHERE singleton = true;
    v_global_count := 1;
  ELSE
    UPDATE public.roleplay_provider_circuit
    SET failure_count = failure_count + 1,
        open_until = CASE
          WHEN failure_count + 1 >= 5 THEN v_now + interval '60 seconds'
          ELSE open_until
        END,
        updated_at = v_now
    WHERE singleton = true
    RETURNING failure_count INTO v_global_count;
  END IF;
END;
$function$;

COMMENT ON COLUMN public.roleplay_generation_guard.failure_timestamps IS
  'Confirmed roleplay provider failures retained for a rolling 30-minute per-user circuit window.';

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure(uuid, text) TO service_role;


-- Count a provider incident at most once per logical turn, even when the same
-- incident later transitions from needs_reconciliation to refunded.
CREATE TABLE IF NOT EXISTS public.roleplay_generation_failure_events (
  turn_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  failure_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, turn_id)
);

ALTER TABLE public.roleplay_generation_failure_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roleplay_generation_failure_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roleplay_generation_failure_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure_once(
  p_user_id uuid,
  p_failure_code text,
  p_turn_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_turn_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_turn_id IS NULL
     OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_failure_events(turn_id, user_id, failure_code)
  VALUES (p_turn_id, p_user_id, left(p_failure_code, 160))
  ON CONFLICT (user_id, turn_id) DO NOTHING
  RETURNING turn_id INTO v_turn_id;

  IF v_turn_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM public.record_roleplay_generation_failure(p_user_id, p_failure_code);
EXCEPTION WHEN OTHERS THEN
  -- Circuit telemetry must never abort an otherwise valid wallet refund/settlement.
  RAISE WARNING 'roleplay_generation_failure_record_failed: %', SQLSTATE;
  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_single_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'refunded' THEN
    PERFORM public.record_roleplay_generation_failure_once(NEW.user_id, NEW.failure_code, NEW.turn_id);
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'settled' THEN
    -- Keep timestamps inside the rolling 30-minute window; only clear the
    -- consecutive-failure compatibility field and any expired cooldown.
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_group_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_charge_user uuid;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'failed' THEN
    SELECT c.user_id INTO v_charge_user
    FROM public.chat_group_turn_charges c
    WHERE c.group_turn_id = NEW.id AND c.status = 'refunded';
    IF v_charge_user IS NOT NULL THEN
      PERFORM public.record_roleplay_generation_failure_once(v_charge_user, NEW.failure_code, NEW.id);
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed' THEN
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_single_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_group_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.track_single_roleplay_generation_outcome() TO service_role;
GRANT EXECUTE ON FUNCTION public.track_group_roleplay_generation_outcome() TO service_role;
 THEN
          substring(p_failure_code from 15 for 3)::integer >= 500
          OR p_failure_code IN ('provider_http_408', 'provider_http_429')
        ELSE true
      END
    )
    OR p_failure_code IN ('empty_output', 'invalid_story_envelope', 'invalid_group_turn_envelope')
    OR p_failure_code LIKE 'invalid\_%\_envelope' ESCAPE '\';
$function$;

REVOKE ALL ON FUNCTION public.is_roleplay_provider_failure(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_roleplay_provider_failure(text) TO service_role;
CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure(
  p_user_id uuid,
  p_failure_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_failure_times timestamptz[];
  v_failures integer;
  v_window_started timestamptz;
  v_global_count integer;
BEGIN
  IF p_user_id IS NULL OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_guard(user_id)
  VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(g.failure_timestamps, '{}'::timestamptz[])
  INTO v_failure_times
  FROM public.roleplay_generation_guard g
  WHERE g.user_id = p_user_id
  FOR UPDATE;

  v_failure_times := array_append(v_failure_times, v_now);
  SELECT COALESCE(array_agg(failed_at ORDER BY failed_at), '{}'::timestamptz[])
  INTO v_failure_times
  FROM unnest(v_failure_times) AS t(failed_at)
  WHERE failed_at > v_now - interval '30 minutes';
  IF cardinality(v_failure_times) > 3 THEN
    v_failure_times := v_failure_times[array_length(v_failure_times, 1) - 2:array_length(v_failure_times, 1)];
  END IF;
  v_failures := cardinality(v_failure_times);

  UPDATE public.roleplay_generation_guard g
  SET failure_timestamps = v_failure_times,
      consecutive_failures = v_failures,
      last_failure_at = v_now,
      cooldown_until = CASE
        WHEN v_failures >= 3 THEN v_now + interval '10 minutes'
        WHEN g.cooldown_until > v_now THEN g.cooldown_until
        ELSE NULL
      END,
      updated_at = v_now
  WHERE g.user_id = p_user_id;

  INSERT INTO public.roleplay_provider_circuit(singleton)
  VALUES (true) ON CONFLICT (singleton) DO NOTHING;

  SELECT c.failure_window_started_at INTO v_window_started
  FROM public.roleplay_provider_circuit c
  WHERE c.singleton = true
  FOR UPDATE;

  IF v_window_started IS NULL OR v_window_started < v_now - interval '60 seconds' THEN
    UPDATE public.roleplay_provider_circuit
    SET failure_window_started_at = v_now,
        failure_count = 1,
        open_until = NULL,
        updated_at = v_now
    WHERE singleton = true;
    v_global_count := 1;
  ELSE
    UPDATE public.roleplay_provider_circuit
    SET failure_count = failure_count + 1,
        open_until = CASE
          WHEN failure_count + 1 >= 5 THEN v_now + interval '60 seconds'
          ELSE open_until
        END,
        updated_at = v_now
    WHERE singleton = true
    RETURNING failure_count INTO v_global_count;
  END IF;
END;
$function$;

COMMENT ON COLUMN public.roleplay_generation_guard.failure_timestamps IS
  'Confirmed roleplay provider failures retained for a rolling 30-minute per-user circuit window.';

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure(uuid, text) TO service_role;


-- Count a provider incident at most once per logical turn, even when the same
-- incident later transitions from needs_reconciliation to refunded.
CREATE TABLE IF NOT EXISTS public.roleplay_generation_failure_events (
  turn_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  failure_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, turn_id)
);

ALTER TABLE public.roleplay_generation_failure_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roleplay_generation_failure_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roleplay_generation_failure_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure_once(
  p_user_id uuid,
  p_failure_code text,
  p_turn_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_turn_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_turn_id IS NULL
     OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_failure_events(turn_id, user_id, failure_code)
  VALUES (p_turn_id, p_user_id, left(p_failure_code, 160))
  ON CONFLICT (user_id, turn_id) DO NOTHING
  RETURNING turn_id INTO v_turn_id;

  IF v_turn_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM public.record_roleplay_generation_failure(p_user_id, p_failure_code);
EXCEPTION WHEN OTHERS THEN
  -- Circuit telemetry must never abort an otherwise valid wallet refund/settlement.
  RAISE WARNING 'roleplay_generation_failure_record_failed: %', SQLSTATE;
  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_single_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'refunded' THEN
    PERFORM public.record_roleplay_generation_failure_once(NEW.user_id, NEW.failure_code, NEW.turn_id);
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'settled' THEN
    -- Keep timestamps inside the rolling 30-minute window; only clear the
    -- consecutive-failure compatibility field and any expired cooldown.
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_group_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_charge_user uuid;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'failed' THEN
    SELECT c.user_id INTO v_charge_user
    FROM public.chat_group_turn_charges c
    WHERE c.group_turn_id = NEW.id AND c.status = 'refunded';
    IF v_charge_user IS NOT NULL THEN
      PERFORM public.record_roleplay_generation_failure_once(v_charge_user, NEW.failure_code, NEW.id);
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed' THEN
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_single_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_group_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.track_single_roleplay_generation_outcome() TO service_role;
GRANT EXECUTE ON FUNCTION public.track_group_roleplay_generation_outcome() TO service_role;

        THEN substring(p_failure_code from 15 for 3)::integer >= 500
          OR p_failure_code IN ('provider_http_408', 'provider_http_429')
        ELSE NOT (
          p_failure_code LIKE 'provider_http_%'
          AND length(p_failure_code) = 17
          AND substring(p_failure_code from 15 for 3) ~ '^[0-9][0-9][0-9]
    OR p_failure_code IN ('empty_output', 'invalid_story_envelope', 'invalid_group_turn_envelope')
    OR p_failure_code LIKE 'invalid\_%\_envelope' ESCAPE '\';
$function$;

REVOKE ALL ON FUNCTION public.is_roleplay_provider_failure(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_roleplay_provider_failure(text) TO service_role;
CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure(
  p_user_id uuid,
  p_failure_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_failure_times timestamptz[];
  v_failures integer;
  v_window_started timestamptz;
  v_global_count integer;
BEGIN
  IF p_user_id IS NULL OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_guard(user_id)
  VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(g.failure_timestamps, '{}'::timestamptz[])
  INTO v_failure_times
  FROM public.roleplay_generation_guard g
  WHERE g.user_id = p_user_id
  FOR UPDATE;

  v_failure_times := array_append(v_failure_times, v_now);
  SELECT COALESCE(array_agg(failed_at ORDER BY failed_at), '{}'::timestamptz[])
  INTO v_failure_times
  FROM unnest(v_failure_times) AS t(failed_at)
  WHERE failed_at > v_now - interval '30 minutes';
  IF cardinality(v_failure_times) > 3 THEN
    v_failure_times := v_failure_times[array_length(v_failure_times, 1) - 2:array_length(v_failure_times, 1)];
  END IF;
  v_failures := cardinality(v_failure_times);

  UPDATE public.roleplay_generation_guard g
  SET failure_timestamps = v_failure_times,
      consecutive_failures = v_failures,
      last_failure_at = v_now,
      cooldown_until = CASE
        WHEN v_failures >= 3 THEN v_now + interval '10 minutes'
        WHEN g.cooldown_until > v_now THEN g.cooldown_until
        ELSE NULL
      END,
      updated_at = v_now
  WHERE g.user_id = p_user_id;

  INSERT INTO public.roleplay_provider_circuit(singleton)
  VALUES (true) ON CONFLICT (singleton) DO NOTHING;

  SELECT c.failure_window_started_at INTO v_window_started
  FROM public.roleplay_provider_circuit c
  WHERE c.singleton = true
  FOR UPDATE;

  IF v_window_started IS NULL OR v_window_started < v_now - interval '60 seconds' THEN
    UPDATE public.roleplay_provider_circuit
    SET failure_window_started_at = v_now,
        failure_count = 1,
        open_until = NULL,
        updated_at = v_now
    WHERE singleton = true;
    v_global_count := 1;
  ELSE
    UPDATE public.roleplay_provider_circuit
    SET failure_count = failure_count + 1,
        open_until = CASE
          WHEN failure_count + 1 >= 5 THEN v_now + interval '60 seconds'
          ELSE open_until
        END,
        updated_at = v_now
    WHERE singleton = true
    RETURNING failure_count INTO v_global_count;
  END IF;
END;
$function$;

COMMENT ON COLUMN public.roleplay_generation_guard.failure_timestamps IS
  'Confirmed roleplay provider failures retained for a rolling 30-minute per-user circuit window.';

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure(uuid, text) TO service_role;


-- Count a provider incident at most once per logical turn, even when the same
-- incident later transitions from needs_reconciliation to refunded.
CREATE TABLE IF NOT EXISTS public.roleplay_generation_failure_events (
  turn_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  failure_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, turn_id)
);

ALTER TABLE public.roleplay_generation_failure_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roleplay_generation_failure_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roleplay_generation_failure_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure_once(
  p_user_id uuid,
  p_failure_code text,
  p_turn_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_turn_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_turn_id IS NULL
     OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_failure_events(turn_id, user_id, failure_code)
  VALUES (p_turn_id, p_user_id, left(p_failure_code, 160))
  ON CONFLICT (user_id, turn_id) DO NOTHING
  RETURNING turn_id INTO v_turn_id;

  IF v_turn_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM public.record_roleplay_generation_failure(p_user_id, p_failure_code);
EXCEPTION WHEN OTHERS THEN
  -- Circuit telemetry must never abort an otherwise valid wallet refund/settlement.
  RAISE WARNING 'roleplay_generation_failure_record_failed: %', SQLSTATE;
  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_single_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'refunded' THEN
    PERFORM public.record_roleplay_generation_failure_once(NEW.user_id, NEW.failure_code, NEW.turn_id);
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'settled' THEN
    -- Keep timestamps inside the rolling 30-minute window; only clear the
    -- consecutive-failure compatibility field and any expired cooldown.
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_group_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_charge_user uuid;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'failed' THEN
    SELECT c.user_id INTO v_charge_user
    FROM public.chat_group_turn_charges c
    WHERE c.group_turn_id = NEW.id AND c.status = 'refunded';
    IF v_charge_user IS NOT NULL THEN
      PERFORM public.record_roleplay_generation_failure_once(v_charge_user, NEW.failure_code, NEW.id);
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed' THEN
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_single_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_group_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.track_single_roleplay_generation_outcome() TO service_role;
GRANT EXECUTE ON FUNCTION public.track_group_roleplay_generation_outcome() TO service_role;
 THEN
          substring(p_failure_code from 15 for 3)::integer >= 500
          OR p_failure_code IN ('provider_http_408', 'provider_http_429')
        ELSE true
      END
    )
    OR p_failure_code IN ('empty_output', 'invalid_story_envelope', 'invalid_group_turn_envelope')
    OR p_failure_code LIKE 'invalid\_%\_envelope' ESCAPE '\';
$function$;

REVOKE ALL ON FUNCTION public.is_roleplay_provider_failure(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_roleplay_provider_failure(text) TO service_role;
CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure(
  p_user_id uuid,
  p_failure_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_failure_times timestamptz[];
  v_failures integer;
  v_window_started timestamptz;
  v_global_count integer;
BEGIN
  IF p_user_id IS NULL OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_guard(user_id)
  VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(g.failure_timestamps, '{}'::timestamptz[])
  INTO v_failure_times
  FROM public.roleplay_generation_guard g
  WHERE g.user_id = p_user_id
  FOR UPDATE;

  v_failure_times := array_append(v_failure_times, v_now);
  SELECT COALESCE(array_agg(failed_at ORDER BY failed_at), '{}'::timestamptz[])
  INTO v_failure_times
  FROM unnest(v_failure_times) AS t(failed_at)
  WHERE failed_at > v_now - interval '30 minutes';
  IF cardinality(v_failure_times) > 3 THEN
    v_failure_times := v_failure_times[array_length(v_failure_times, 1) - 2:array_length(v_failure_times, 1)];
  END IF;
  v_failures := cardinality(v_failure_times);

  UPDATE public.roleplay_generation_guard g
  SET failure_timestamps = v_failure_times,
      consecutive_failures = v_failures,
      last_failure_at = v_now,
      cooldown_until = CASE
        WHEN v_failures >= 3 THEN v_now + interval '10 minutes'
        WHEN g.cooldown_until > v_now THEN g.cooldown_until
        ELSE NULL
      END,
      updated_at = v_now
  WHERE g.user_id = p_user_id;

  INSERT INTO public.roleplay_provider_circuit(singleton)
  VALUES (true) ON CONFLICT (singleton) DO NOTHING;

  SELECT c.failure_window_started_at INTO v_window_started
  FROM public.roleplay_provider_circuit c
  WHERE c.singleton = true
  FOR UPDATE;

  IF v_window_started IS NULL OR v_window_started < v_now - interval '60 seconds' THEN
    UPDATE public.roleplay_provider_circuit
    SET failure_window_started_at = v_now,
        failure_count = 1,
        open_until = NULL,
        updated_at = v_now
    WHERE singleton = true;
    v_global_count := 1;
  ELSE
    UPDATE public.roleplay_provider_circuit
    SET failure_count = failure_count + 1,
        open_until = CASE
          WHEN failure_count + 1 >= 5 THEN v_now + interval '60 seconds'
          ELSE open_until
        END,
        updated_at = v_now
    WHERE singleton = true
    RETURNING failure_count INTO v_global_count;
  END IF;
END;
$function$;

COMMENT ON COLUMN public.roleplay_generation_guard.failure_timestamps IS
  'Confirmed roleplay provider failures retained for a rolling 30-minute per-user circuit window.';

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure(uuid, text) TO service_role;


-- Count a provider incident at most once per logical turn, even when the same
-- incident later transitions from needs_reconciliation to refunded.
CREATE TABLE IF NOT EXISTS public.roleplay_generation_failure_events (
  turn_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  failure_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, turn_id)
);

ALTER TABLE public.roleplay_generation_failure_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roleplay_generation_failure_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roleplay_generation_failure_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure_once(
  p_user_id uuid,
  p_failure_code text,
  p_turn_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_turn_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_turn_id IS NULL
     OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_failure_events(turn_id, user_id, failure_code)
  VALUES (p_turn_id, p_user_id, left(p_failure_code, 160))
  ON CONFLICT (user_id, turn_id) DO NOTHING
  RETURNING turn_id INTO v_turn_id;

  IF v_turn_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM public.record_roleplay_generation_failure(p_user_id, p_failure_code);
EXCEPTION WHEN OTHERS THEN
  -- Circuit telemetry must never abort an otherwise valid wallet refund/settlement.
  RAISE WARNING 'roleplay_generation_failure_record_failed: %', SQLSTATE;
  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_single_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'refunded' THEN
    PERFORM public.record_roleplay_generation_failure_once(NEW.user_id, NEW.failure_code, NEW.turn_id);
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'settled' THEN
    -- Keep timestamps inside the rolling 30-minute window; only clear the
    -- consecutive-failure compatibility field and any expired cooldown.
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_group_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_charge_user uuid;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'failed' THEN
    SELECT c.user_id INTO v_charge_user
    FROM public.chat_group_turn_charges c
    WHERE c.group_turn_id = NEW.id AND c.status = 'refunded';
    IF v_charge_user IS NOT NULL THEN
      PERFORM public.record_roleplay_generation_failure_once(v_charge_user, NEW.failure_code, NEW.id);
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed' THEN
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_single_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_group_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.track_single_roleplay_generation_outcome() TO service_role;
GRANT EXECUTE ON FUNCTION public.track_group_roleplay_generation_outcome() TO service_role;

        )
      END
    OR p_failure_code IN ('empty_output', 'invalid_story_envelope', 'invalid_group_turn_envelope')
    OR p_failure_code LIKE 'invalid\_%\_envelope' ESCAPE '\';
$function$;

REVOKE ALL ON FUNCTION public.is_roleplay_provider_failure(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_roleplay_provider_failure(text) TO service_role;
CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure(
  p_user_id uuid,
  p_failure_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_failure_times timestamptz[];
  v_failures integer;
  v_window_started timestamptz;
  v_global_count integer;
BEGIN
  IF p_user_id IS NULL OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_guard(user_id)
  VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(g.failure_timestamps, '{}'::timestamptz[])
  INTO v_failure_times
  FROM public.roleplay_generation_guard g
  WHERE g.user_id = p_user_id
  FOR UPDATE;

  v_failure_times := array_append(v_failure_times, v_now);
  SELECT COALESCE(array_agg(failed_at ORDER BY failed_at), '{}'::timestamptz[])
  INTO v_failure_times
  FROM unnest(v_failure_times) AS t(failed_at)
  WHERE failed_at > v_now - interval '30 minutes';
  IF cardinality(v_failure_times) > 3 THEN
    v_failure_times := v_failure_times[array_length(v_failure_times, 1) - 2:array_length(v_failure_times, 1)];
  END IF;
  v_failures := cardinality(v_failure_times);

  UPDATE public.roleplay_generation_guard g
  SET failure_timestamps = v_failure_times,
      consecutive_failures = v_failures,
      last_failure_at = v_now,
      cooldown_until = CASE
        WHEN v_failures >= 3 THEN v_now + interval '10 minutes'
        WHEN g.cooldown_until > v_now THEN g.cooldown_until
        ELSE NULL
      END,
      updated_at = v_now
  WHERE g.user_id = p_user_id;

  INSERT INTO public.roleplay_provider_circuit(singleton)
  VALUES (true) ON CONFLICT (singleton) DO NOTHING;

  SELECT c.failure_window_started_at INTO v_window_started
  FROM public.roleplay_provider_circuit c
  WHERE c.singleton = true
  FOR UPDATE;

  IF v_window_started IS NULL OR v_window_started < v_now - interval '60 seconds' THEN
    UPDATE public.roleplay_provider_circuit
    SET failure_window_started_at = v_now,
        failure_count = 1,
        open_until = NULL,
        updated_at = v_now
    WHERE singleton = true;
    v_global_count := 1;
  ELSE
    UPDATE public.roleplay_provider_circuit
    SET failure_count = failure_count + 1,
        open_until = CASE
          WHEN failure_count + 1 >= 5 THEN v_now + interval '60 seconds'
          ELSE open_until
        END,
        updated_at = v_now
    WHERE singleton = true
    RETURNING failure_count INTO v_global_count;
  END IF;
END;
$function$;

COMMENT ON COLUMN public.roleplay_generation_guard.failure_timestamps IS
  'Confirmed roleplay provider failures retained for a rolling 30-minute per-user circuit window.';

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure(uuid, text) TO service_role;


-- Count a provider incident at most once per logical turn, even when the same
-- incident later transitions from needs_reconciliation to refunded.
CREATE TABLE IF NOT EXISTS public.roleplay_generation_failure_events (
  turn_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  failure_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, turn_id)
);

ALTER TABLE public.roleplay_generation_failure_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roleplay_generation_failure_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roleplay_generation_failure_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure_once(
  p_user_id uuid,
  p_failure_code text,
  p_turn_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_turn_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_turn_id IS NULL
     OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_failure_events(turn_id, user_id, failure_code)
  VALUES (p_turn_id, p_user_id, left(p_failure_code, 160))
  ON CONFLICT (user_id, turn_id) DO NOTHING
  RETURNING turn_id INTO v_turn_id;

  IF v_turn_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM public.record_roleplay_generation_failure(p_user_id, p_failure_code);
EXCEPTION WHEN OTHERS THEN
  -- Circuit telemetry must never abort an otherwise valid wallet refund/settlement.
  RAISE WARNING 'roleplay_generation_failure_record_failed: %', SQLSTATE;
  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_single_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'refunded' THEN
    PERFORM public.record_roleplay_generation_failure_once(NEW.user_id, NEW.failure_code, NEW.turn_id);
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'settled' THEN
    -- Keep timestamps inside the rolling 30-minute window; only clear the
    -- consecutive-failure compatibility field and any expired cooldown.
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_group_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_charge_user uuid;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'failed' THEN
    SELECT c.user_id INTO v_charge_user
    FROM public.chat_group_turn_charges c
    WHERE c.group_turn_id = NEW.id AND c.status = 'refunded';
    IF v_charge_user IS NOT NULL THEN
      PERFORM public.record_roleplay_generation_failure_once(v_charge_user, NEW.failure_code, NEW.id);
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed' THEN
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_single_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_group_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.track_single_roleplay_generation_outcome() TO service_role;
GRANT EXECUTE ON FUNCTION public.track_group_roleplay_generation_outcome() TO service_role;
 THEN
          substring(p_failure_code from 15 for 3)::integer >= 500
          OR p_failure_code IN ('provider_http_408', 'provider_http_429')
        ELSE true
      END
    )
    OR p_failure_code IN ('empty_output', 'invalid_story_envelope', 'invalid_group_turn_envelope')
    OR p_failure_code LIKE 'invalid\_%\_envelope' ESCAPE '\';
$function$;

REVOKE ALL ON FUNCTION public.is_roleplay_provider_failure(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_roleplay_provider_failure(text) TO service_role;
CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure(
  p_user_id uuid,
  p_failure_code text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_failure_times timestamptz[];
  v_failures integer;
  v_window_started timestamptz;
  v_global_count integer;
BEGIN
  IF p_user_id IS NULL OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_guard(user_id)
  VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(g.failure_timestamps, '{}'::timestamptz[])
  INTO v_failure_times
  FROM public.roleplay_generation_guard g
  WHERE g.user_id = p_user_id
  FOR UPDATE;

  v_failure_times := array_append(v_failure_times, v_now);
  SELECT COALESCE(array_agg(failed_at ORDER BY failed_at), '{}'::timestamptz[])
  INTO v_failure_times
  FROM unnest(v_failure_times) AS t(failed_at)
  WHERE failed_at > v_now - interval '30 minutes';
  IF cardinality(v_failure_times) > 3 THEN
    v_failure_times := v_failure_times[array_length(v_failure_times, 1) - 2:array_length(v_failure_times, 1)];
  END IF;
  v_failures := cardinality(v_failure_times);

  UPDATE public.roleplay_generation_guard g
  SET failure_timestamps = v_failure_times,
      consecutive_failures = v_failures,
      last_failure_at = v_now,
      cooldown_until = CASE
        WHEN v_failures >= 3 THEN v_now + interval '10 minutes'
        WHEN g.cooldown_until > v_now THEN g.cooldown_until
        ELSE NULL
      END,
      updated_at = v_now
  WHERE g.user_id = p_user_id;

  INSERT INTO public.roleplay_provider_circuit(singleton)
  VALUES (true) ON CONFLICT (singleton) DO NOTHING;

  SELECT c.failure_window_started_at INTO v_window_started
  FROM public.roleplay_provider_circuit c
  WHERE c.singleton = true
  FOR UPDATE;

  IF v_window_started IS NULL OR v_window_started < v_now - interval '60 seconds' THEN
    UPDATE public.roleplay_provider_circuit
    SET failure_window_started_at = v_now,
        failure_count = 1,
        open_until = NULL,
        updated_at = v_now
    WHERE singleton = true;
    v_global_count := 1;
  ELSE
    UPDATE public.roleplay_provider_circuit
    SET failure_count = failure_count + 1,
        open_until = CASE
          WHEN failure_count + 1 >= 5 THEN v_now + interval '60 seconds'
          ELSE open_until
        END,
        updated_at = v_now
    WHERE singleton = true
    RETURNING failure_count INTO v_global_count;
  END IF;
END;
$function$;

COMMENT ON COLUMN public.roleplay_generation_guard.failure_timestamps IS
  'Confirmed roleplay provider failures retained for a rolling 30-minute per-user circuit window.';

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure(uuid, text) TO service_role;


-- Count a provider incident at most once per logical turn, even when the same
-- incident later transitions from needs_reconciliation to refunded.
CREATE TABLE IF NOT EXISTS public.roleplay_generation_failure_events (
  turn_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  failure_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, turn_id)
);

ALTER TABLE public.roleplay_generation_failure_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roleplay_generation_failure_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roleplay_generation_failure_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_roleplay_generation_failure_once(
  p_user_id uuid,
  p_failure_code text,
  p_turn_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_turn_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_turn_id IS NULL
     OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_failure_events(turn_id, user_id, failure_code)
  VALUES (p_turn_id, p_user_id, left(p_failure_code, 160))
  ON CONFLICT (user_id, turn_id) DO NOTHING
  RETURNING turn_id INTO v_turn_id;

  IF v_turn_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM public.record_roleplay_generation_failure(p_user_id, p_failure_code);
EXCEPTION WHEN OTHERS THEN
  -- Circuit telemetry must never abort an otherwise valid wallet refund/settlement.
  RAISE WARNING 'roleplay_generation_failure_record_failed: %', SQLSTATE;
  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_single_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'refunded' THEN
    PERFORM public.record_roleplay_generation_failure_once(NEW.user_id, NEW.failure_code, NEW.turn_id);
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'settled' THEN
    -- Keep timestamps inside the rolling 30-minute window; only clear the
    -- consecutive-failure compatibility field and any expired cooldown.
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.track_group_roleplay_generation_outcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_charge_user uuid;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'failed' THEN
    SELECT c.user_id INTO v_charge_user
    FROM public.chat_group_turn_charges c
    WHERE c.group_turn_id = NEW.id AND c.status = 'refunded';
    IF v_charge_user IS NOT NULL THEN
      PERFORM public.record_roleplay_generation_failure_once(v_charge_user, NEW.failure_code, NEW.id);
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed' THEN
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0,
        cooldown_until = CASE WHEN cooldown_until > clock_timestamp() THEN cooldown_until ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_single_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_group_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure_once(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.track_single_roleplay_generation_outcome() TO service_role;
GRANT EXECUTE ON FUNCTION public.track_group_roleplay_generation_outcome() TO service_role;
