-- Shared retry protection for single and group Story generation.
-- Only confirmed provider/envelope failures count. Ambiguous outcomes never reach
-- these transitions and remain protected by needs_reconciliation.

CREATE TABLE IF NOT EXISTS public.roleplay_generation_guard (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  cooldown_until timestamptz,
  last_failure_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.roleplay_provider_circuit (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  failure_window_started_at timestamptz,
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  open_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO public.roleplay_provider_circuit(singleton)
VALUES (true) ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE public.roleplay_generation_guard ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roleplay_provider_circuit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.roleplay_generation_guard FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.roleplay_provider_circuit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roleplay_generation_guard TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roleplay_provider_circuit TO service_role;

CREATE OR REPLACE FUNCTION public.is_roleplay_provider_failure(p_failure_code text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT (
      COALESCE(p_failure_code, '') LIKE 'provider\_%' ESCAPE '\'
      AND p_failure_code NOT IN ('provider_content_rejected', 'provider_request_rejected')
    )
    OR p_failure_code IN ('empty_output', 'invalid_story_envelope', 'invalid_group_turn_envelope')
    OR p_failure_code LIKE 'invalid\_%\_envelope' ESCAPE '\';
$function$;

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
  v_failures integer;
  v_window_started timestamptz;
  v_global_count integer;
BEGIN
  IF p_user_id IS NULL OR NOT public.is_roleplay_provider_failure(p_failure_code) THEN
    RETURN;
  END IF;

  INSERT INTO public.roleplay_generation_guard(user_id)
  VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;

  UPDATE public.roleplay_generation_guard g
  SET consecutive_failures = g.consecutive_failures + 1,
      last_failure_at = clock_timestamp(),
      cooldown_until = CASE
        WHEN g.consecutive_failures + 1 >= 6 THEN clock_timestamp() + interval '15 minutes'
        WHEN g.consecutive_failures + 1 >= 4 THEN clock_timestamp() + interval '5 minutes'
        WHEN g.consecutive_failures + 1 >= 2 THEN clock_timestamp() + interval '60 seconds'
        ELSE NULL
      END,
      updated_at = clock_timestamp()
  WHERE g.user_id = p_user_id
  RETURNING consecutive_failures INTO v_failures;

  INSERT INTO public.roleplay_provider_circuit(singleton)
  VALUES (true) ON CONFLICT (singleton) DO NOTHING;

  SELECT c.failure_window_started_at INTO v_window_started
  FROM public.roleplay_provider_circuit c
  WHERE c.singleton = true
  FOR UPDATE;

  IF v_window_started IS NULL OR v_window_started < clock_timestamp() - interval '60 seconds' THEN
    UPDATE public.roleplay_provider_circuit
    SET failure_window_started_at = clock_timestamp(),
        failure_count = 1,
        open_until = NULL,
        updated_at = clock_timestamp()
    WHERE singleton = true;
    v_global_count := 1;
  ELSE
    UPDATE public.roleplay_provider_circuit
    SET failure_count = failure_count + 1,
        open_until = CASE
          WHEN failure_count + 1 >= 5 THEN clock_timestamp() + interval '60 seconds'
          ELSE open_until
        END,
        updated_at = clock_timestamp()
    WHERE singleton = true
    RETURNING failure_count INTO v_global_count;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.assert_roleplay_generation_allowed(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_cooldown timestamptz;
  v_open_until timestamptz;
BEGIN
  SELECT c.open_until INTO v_open_until
  FROM public.roleplay_provider_circuit c
  WHERE c.singleton = true;

  IF v_open_until IS NOT NULL AND v_open_until > clock_timestamp() THEN
    RAISE EXCEPTION 'roleplay_provider_circuit_open:%',
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_open_until - clock_timestamp())))::integer)
      USING ERRCODE = 'P0001';
  END IF;

  SELECT g.cooldown_until INTO v_cooldown
  FROM public.roleplay_generation_guard g
  WHERE g.user_id = p_user_id;

  IF v_cooldown IS NOT NULL AND v_cooldown > clock_timestamp() THEN
    RAISE EXCEPTION 'roleplay_generation_cooldown:%',
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_cooldown - clock_timestamp())))::integer)
      USING ERRCODE = 'P0001';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_roleplay_generation_reservation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  PERFORM public.assert_roleplay_generation_allowed(NEW.user_id);
  RETURN NEW;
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
    PERFORM public.record_roleplay_generation_failure(NEW.user_id, NEW.failure_code);
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'settled' THEN
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0, cooldown_until = NULL, updated_at = clock_timestamp()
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
      PERFORM public.record_roleplay_generation_failure(v_charge_user, NEW.failure_code);
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed' THEN
    UPDATE public.roleplay_generation_guard
    SET consecutive_failures = 0, cooldown_until = NULL, updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS guard_single_roleplay_generation_reservation ON public.chat_turn_charges;
CREATE TRIGGER guard_single_roleplay_generation_reservation
BEFORE INSERT ON public.chat_turn_charges
FOR EACH ROW EXECUTE FUNCTION public.guard_roleplay_generation_reservation();

DROP TRIGGER IF EXISTS guard_group_roleplay_generation_reservation ON public.chat_group_turn_charges;
CREATE TRIGGER guard_group_roleplay_generation_reservation
BEFORE INSERT ON public.chat_group_turn_charges
FOR EACH ROW EXECUTE FUNCTION public.guard_roleplay_generation_reservation();

DROP TRIGGER IF EXISTS track_single_roleplay_generation_outcome ON public.chat_turn_charges;
CREATE TRIGGER track_single_roleplay_generation_outcome
AFTER UPDATE OF status ON public.chat_turn_charges
FOR EACH ROW EXECUTE FUNCTION public.track_single_roleplay_generation_outcome();

DROP TRIGGER IF EXISTS track_group_roleplay_generation_outcome ON public.chat_group_turns;
CREATE TRIGGER track_group_roleplay_generation_outcome
AFTER UPDATE OF status ON public.chat_group_turns
FOR EACH ROW EXECUTE FUNCTION public.track_group_roleplay_generation_outcome();

REVOKE ALL ON FUNCTION public.is_roleplay_provider_failure(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_roleplay_generation_failure(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assert_roleplay_generation_allowed(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_roleplay_generation_reservation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_single_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.track_group_roleplay_generation_outcome() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_roleplay_provider_failure(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_roleplay_generation_failure(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.assert_roleplay_generation_allowed(uuid) TO service_role;
