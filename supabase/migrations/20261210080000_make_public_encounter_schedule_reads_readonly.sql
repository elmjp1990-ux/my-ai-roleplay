-- Separate public city-map previews from trusted Encounter decision persistence.
-- Public schedule RPCs may read existing decisions or calculate an ephemeral preview,
-- but must not insert/delete weather decision rows. The authenticated server path keeps
-- using the compatibility resolver, which persists the selected occurrence.
BEGIN;

CREATE OR REPLACE FUNCTION public.resolve_encounter_character_schedule_internal(p_character_id uuid, p_user_id uuid, p_location_key text, p_at timestamp with time zone, p_persist_decision boolean)
 RETURNS TABLE(schedule_id uuid, weekday smallint, day_type text, start_time time without time zone, end_time time without time zone, location_key text, activity text, priority smallint, source_type text, variant_key text, variant_weight smallint, encounter_greeting text, is_outdoor boolean, rain_fallback_location_key text, rain_fallback_activity text, rain_fallback_greeting text, scheduled_start_at timestamp with time zone, scheduled_end_at timestamp with time zone)
 LANGUAGE plpgsql
 VOLATILE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_local timestamp;
  v_local_date date;
  v_local_time time;
  v_schedule_date date;
  v_schedule_day integer;
  v_day_type text;
  v_special_event_key text;
  v_variant_roll integer;
  v_primary_weight integer;
  v_variant_key text;
  v_option_roll integer;
  v_selected_schedule_id uuid;
  v_is_raining boolean := false;
  v_weather_text text := '多雲';
  v_row public.character_schedules%ROWTYPE;
  v_decision public.encounter_schedule_weather_decisions%ROWTYPE;
  v_effective_location text;
  v_effective_activity text;
  v_effective_greeting text;
  v_effective_is_outdoor boolean;
  v_start_local timestamp;
  v_end_local timestamp;
BEGIN
  v_local := p_at AT TIME ZONE 'Asia/Taipei';
  v_local_date := v_local::date;
  v_local_time := v_local::time;
  SELECT weather.is_raining, weather.weather_text
    INTO v_is_raining, v_weather_text
  FROM public.get_encounter_city_weather() AS weather;
  v_is_raining := COALESCE(v_is_raining, false);
  v_weather_text := COALESCE(v_weather_text, '多雲');

  -- Keep only recent decisions; old schedule occurrences are no longer resolvable.
  IF p_persist_decision IS TRUE THEN
    DELETE FROM public.encounter_schedule_weather_decisions d
    USING public.character_schedules s
    WHERE d.schedule_id = s.id
      AND s.character_id = p_character_id
      AND d.scheduled_end_at < (p_at - interval '2 days');
  END IF;

  FOR v_row IN
    SELECT s.*
    FROM public.characters c
    JOIN public.character_schedules s ON s.character_id = c.id
    WHERE c.id = p_character_id
      AND c.visibility = 'public'
      AND c.deleted_at IS NULL
      AND c.review_status = 'approved'
      AND c.rights_confirmed IS TRUE
      AND (
        c.is_nsfw IS NOT TRUE
        OR EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = p_user_id
            AND p.birthdate IS NOT NULL
            AND p.birthdate <= (CURRENT_DATE - interval '18 years')::date
        )
      )
      AND s.is_active IS TRUE
      -- character_schedules stores the complete AI intent, including locations
      -- that are not currently encounterable. Only resolve rows whose scene is
      -- presently exposed by the server-owned catalog. Adding/enabling a scene
      -- makes the retained intent resolvable without another AI request.
      AND EXISTS (
        SELECT 1
        FROM public.get_encounter_scene_catalog() AS available_scene
        WHERE available_scene.location_key = COALESCE(s.location_key, public.resolve_encounter_scene_location_key(s.location_description))
      )
      -- Ignore the old pre-AI placeholder rows (all-day, every-place, priority 0).
      -- Keep the historical rows intact; only prevent them from being treated as live schedules.
      AND NOT (
        s.source_type = 'legacy'
        AND s.start_time = TIME '00:00'
        AND s.end_time = TIME '23:59'
        AND COALESCE(s.priority, 0) = 0
      )
      AND (
        (s.start_time < s.end_time AND v_local_time >= s.start_time AND v_local_time < s.end_time)
        OR
        (s.start_time > s.end_time AND (v_local_time >= s.start_time OR v_local_time < s.end_time))
      )
    ORDER BY
      CASE s.source_type WHEN 'manual' THEN 3 WHEN 'ai' THEN 2 ELSE 1 END DESC,
      CASE s.special_event_key
        WHEN 'lunar_new_year' THEN 4
        WHEN 'valentines_day' THEN 4
        WHEN 'christmas' THEN 4
        WHEN 'taiwan_public_holiday' THEN 3
        ELSE 0
      END DESC,
      s.priority DESC,
      s.start_time
  LOOP
    v_schedule_date := CASE
      WHEN v_row.start_time > v_row.end_time AND v_local_time < v_row.end_time
        THEN v_local_date - 1
      ELSE v_local_date
    END;
    v_schedule_day := EXTRACT(DOW FROM v_schedule_date)::integer;

    SELECT CASE
      WHEN d.day_type = 'workday' THEN 'weekday'
      WHEN d.day_type = 'holiday' THEN 'holiday'
      WHEN d.calendar_date IS NULL AND v_schedule_day IN (0, 6) THEN 'holiday'
      ELSE 'weekday'
    END INTO v_day_type
    FROM (SELECT v_schedule_date AS calendar_date) current_day
    LEFT JOIN public.taiwan_calendar_days d ON d.calendar_date = current_day.calendar_date;

    v_special_event_key := public.resolve_encounter_special_event_key(v_schedule_date);
    IF v_row.special_event_key IS NOT NULL THEN
      IF v_row.special_event_key IS DISTINCT FROM v_special_event_key
         AND NOT (
           v_row.special_event_key = 'taiwan_public_holiday'
           AND EXISTS (
             SELECT 1
             FROM public.taiwan_calendar_days d
             WHERE d.calendar_date = v_schedule_date
               AND d.day_type = 'holiday'
               AND NULLIF(pg_catalog.btrim(d.holiday_name), '') IS NOT NULL
           )
         ) THEN
        CONTINUE;
      END IF;
    ELSIF v_row.source_type = 'ai' OR v_row.variant_key IN ('option_1', 'option_2', 'option_3') THEN
      IF v_row.day_type <> v_day_type THEN CONTINUE; END IF;
      IF v_row.variant_key IN ('primary', 'alternative') THEN
        SELECT s.variant_weight INTO v_primary_weight
        FROM public.character_schedules s
        WHERE s.character_id = p_character_id
          AND s.source_type = 'ai'
          AND s.is_active IS TRUE
          AND s.day_type = v_day_type
          AND s.variant_key = 'primary'
          AND s.special_event_key IS NULL
        ORDER BY s.priority DESC, s.start_time
        LIMIT 1;
        v_primary_weight := COALESCE(v_primary_weight, CASE WHEN v_day_type = 'weekday' THEN 80 ELSE 60 END);
        v_variant_roll := pg_catalog.mod(
          pg_catalog.abs(pg_catalog.hashtext(p_character_id::text || v_schedule_date::text || v_day_type)::bigint),
          100
        )::integer;
        v_variant_key := CASE WHEN v_variant_roll < v_primary_weight THEN 'primary' ELSE 'alternative' END;
        IF v_row.variant_key <> v_variant_key THEN CONTINUE; END IF;
      ELSE
        v_option_roll := pg_catalog.mod(
          pg_catalog.abs(pg_catalog.hashtext(
            p_character_id::text || v_schedule_date::text || v_row.start_time::text || 'hourly-options-v1'
          )::bigint),
          100
        )::integer;
        SELECT weighted.id INTO v_selected_schedule_id
        FROM (
          SELECT option_row.id,
            pg_catalog.sum(option_row.variant_weight) OVER (
              ORDER BY option_row.variant_key
              ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
            ) AS cumulative_weight
          FROM public.character_schedules option_row
          WHERE option_row.character_id = p_character_id
            AND option_row.source_type = v_row.source_type
            AND option_row.is_active IS TRUE
            AND option_row.day_type = v_day_type
            AND option_row.special_event_key IS NULL
            AND option_row.start_time = v_row.start_time
            AND option_row.end_time = v_row.end_time
            AND option_row.variant_key IN ('option_1', 'option_2', 'option_3')
        ) AS weighted
        WHERE weighted.cumulative_weight > v_option_roll
        ORDER BY weighted.cumulative_weight
        LIMIT 1;
        IF v_row.id IS DISTINCT FROM v_selected_schedule_id THEN CONTINUE; END IF;
      END IF;
    ELSE
      IF v_row.weekday IS NOT NULL AND v_row.weekday <> v_schedule_day THEN CONTINUE; END IF;
      IF NOT (
        v_row.day_type = 'any'
        OR (v_row.day_type = 'weekday' AND v_day_type = 'weekday')
        OR (v_row.day_type = 'weekend' AND v_schedule_day IN (0, 6))
        OR (v_row.day_type = 'holiday' AND v_day_type = 'holiday')
      ) THEN CONTINUE; END IF;
    END IF;

    v_start_local := v_schedule_date + v_row.start_time;
    v_end_local := v_schedule_date + v_row.end_time
      + CASE WHEN v_row.end_time <= v_row.start_time THEN interval '1 day' ELSE interval '0' END;

    SELECT * INTO v_decision
    FROM public.encounter_schedule_weather_decisions d
    WHERE d.schedule_id = v_row.id
      AND d.scheduled_start_at = (v_start_local AT TIME ZONE 'Asia/Taipei');

    IF NOT FOUND THEN
      v_effective_location := CASE
        WHEN v_is_raining IS TRUE AND v_row.is_outdoor IS TRUE
          THEN COALESCE(v_row.rain_fallback_location_key, v_row.location_key,
            public.resolve_encounter_scene_location_key(v_row.location_description))
        ELSE COALESCE(v_row.location_key,
            public.resolve_encounter_scene_location_key(v_row.location_description)) END;
      v_effective_activity := CASE
        WHEN v_is_raining IS TRUE AND v_row.is_outdoor IS TRUE
          THEN COALESCE(v_row.rain_fallback_activity, v_row.activity)
        ELSE v_row.activity END;
      v_effective_greeting := CASE
        WHEN v_is_raining IS TRUE AND v_row.is_outdoor IS TRUE
          THEN COALESCE(v_row.rain_fallback_greeting, v_row.encounter_greeting)
        ELSE v_row.encounter_greeting END;
      v_effective_is_outdoor := CASE
        WHEN v_is_raining IS TRUE AND v_row.is_outdoor IS TRUE
          THEN false ELSE v_row.is_outdoor END;

      IF p_persist_decision IS TRUE THEN
      INSERT INTO public.encounter_schedule_weather_decisions (
        schedule_id, scheduled_start_at, scheduled_end_at, location_key, activity,
        encounter_greeting, is_outdoor, decided_weather_text, decided_is_raining
      ) VALUES (
        v_row.id, (v_start_local AT TIME ZONE 'Asia/Taipei'),
        (v_end_local AT TIME ZONE 'Asia/Taipei'),
        v_effective_location, v_effective_activity, COALESCE(v_effective_greeting, ''),
        v_effective_is_outdoor, v_weather_text, v_is_raining
      ) ON CONFLICT ON CONSTRAINT encounter_schedule_weather_decisions_pkey DO NOTHING;

      SELECT * INTO v_decision
      FROM public.encounter_schedule_weather_decisions d
      WHERE d.schedule_id = v_row.id
        AND d.scheduled_start_at = (v_start_local AT TIME ZONE 'Asia/Taipei');
      ELSE
        v_decision.location_key := v_effective_location;
        v_decision.activity := v_effective_activity;
        v_decision.encounter_greeting := COALESCE(v_effective_greeting, '');
        v_decision.is_outdoor := v_effective_is_outdoor;
      END IF;
    END IF;

    IF p_location_key IS NOT NULL AND v_decision.location_key <> p_location_key THEN
      CONTINUE;
    END IF;

    RETURN QUERY SELECT
      v_row.id,
      v_schedule_day::smallint,
      v_day_type,
      v_row.start_time,
      v_row.end_time,
      v_decision.location_key,
      v_decision.activity,
      v_row.priority,
      v_row.source_type,
      v_row.variant_key,
      v_row.variant_weight,
      v_decision.encounter_greeting,
      v_decision.is_outdoor,
      v_row.rain_fallback_location_key,
      v_row.rain_fallback_activity,
      v_row.rain_fallback_greeting,
      v_start_local AT TIME ZONE 'Asia/Taipei',
      v_end_local AT TIME ZONE 'Asia/Taipei';
    RETURN;
  END LOOP;
END;
$function$
;

REVOKE ALL ON FUNCTION public.resolve_encounter_character_schedule_internal(uuid,uuid,text,timestamptz,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_encounter_character_schedule_internal(uuid,uuid,text,timestamptz,boolean)
  TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_encounter_character_schedule(p_character_id uuid, p_user_id uuid DEFAULT auth.uid(), p_location_key text DEFAULT NULL::text, p_at timestamp with time zone DEFAULT now())
 RETURNS TABLE(schedule_id uuid, weekday smallint, day_type text, start_time time without time zone, end_time time without time zone, location_key text, activity text, priority smallint, source_type text, variant_key text, variant_weight smallint, encounter_greeting text, is_outdoor boolean, rain_fallback_location_key text, rain_fallback_activity text, rain_fallback_greeting text, scheduled_start_at timestamp with time zone, scheduled_end_at timestamp with time zone)
 LANGUAGE sql
 VOLATILE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT *
  FROM public.resolve_encounter_character_schedule_internal(
    p_character_id, p_user_id, p_location_key, p_at, true
  );
$function$;

REVOKE ALL ON FUNCTION public.resolve_encounter_character_schedule(uuid,uuid,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_encounter_character_schedule(uuid,uuid,text,timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.get_encounter_character_schedule(p_character_id uuid)
 RETURNS TABLE(weekday smallint, day_type text, start_time time without time zone, end_time time without time zone, location_key text, activity text, priority smallint, encounter_greeting text, is_outdoor boolean, rain_fallback_location_key text, rain_fallback_activity text, rain_fallback_greeting text, source_type text, variant_key text, variant_weight smallint)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
    r.weekday, r.day_type, r.start_time, r.end_time, r.location_key, r.activity,
    r.priority, r.encounter_greeting, r.is_outdoor, r.rain_fallback_location_key,
    r.rain_fallback_activity, r.rain_fallback_greeting, r.source_type, r.variant_key, r.variant_weight
  FROM public.resolve_encounter_character_schedule_internal(p_character_id, auth.uid(), NULL, pg_catalog.now(), false) r;
$function$
;

CREATE OR REPLACE FUNCTION public.get_encounter_character_schedules(p_character_ids uuid[])
 RETURNS TABLE(character_id uuid, weekday smallint, day_type text, start_time time without time zone, end_time time without time zone, location_key text, activity text, priority smallint, encounter_greeting text, is_outdoor boolean, rain_fallback_location_key text, rain_fallback_activity text, rain_fallback_greeting text, source_type text, variant_key text, variant_weight smallint)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
    c.id,
    resolved.weekday,
    resolved.day_type,
    resolved.start_time,
    resolved.end_time,
    resolved.location_key,
    resolved.activity,
    resolved.priority,
    resolved.encounter_greeting,
    resolved.is_outdoor,
    resolved.rain_fallback_location_key,
    resolved.rain_fallback_activity,
    resolved.rain_fallback_greeting,
    resolved.source_type,
    resolved.variant_key,
    resolved.variant_weight
  FROM (
    SELECT DISTINCT requested.character_id
    FROM pg_catalog.unnest(
      CASE
        WHEN p_character_ids IS NOT NULL
          AND pg_catalog.cardinality(p_character_ids) BETWEEN 1 AND 10
        THEN p_character_ids
        ELSE ARRAY[]::uuid[]
      END
    ) AS requested(character_id)
    WHERE requested.character_id IS NOT NULL
  ) AS requested
  JOIN public.characters c ON c.id = requested.character_id
  CROSS JOIN LATERAL public.resolve_encounter_character_schedule_internal(
    c.id,
    (SELECT auth.uid()),
    NULL,
    pg_catalog.now(),
    false
  ) AS resolved
  WHERE p_character_ids IS NOT NULL
    AND pg_catalog.cardinality(p_character_ids) BETWEEN 1 AND 10
    AND c.visibility = 'public'
    AND c.review_status = 'approved'
    AND c.rights_confirmed IS TRUE
    AND c.deleted_at IS NULL
  ORDER BY c.id, resolved.priority DESC, resolved.start_time;
$function$
;

CREATE OR REPLACE FUNCTION public.get_encounter_character_schedules_with_scene(p_character_ids uuid[])
 RETURNS TABLE(character_id uuid, weekday smallint, day_type text, start_time time without time zone, end_time time without time zone, location_key text, activity text, scene_description text, priority smallint, encounter_greeting text, is_outdoor boolean, rain_fallback_location_key text, rain_fallback_activity text, rain_fallback_greeting text, source_type text, variant_key text, variant_weight smallint)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
    c.id,
    resolved.weekday,
    resolved.day_type,
    resolved.start_time,
    resolved.end_time,
    resolved.location_key,
    resolved.activity,
    s.scene_description,
    resolved.priority,
    resolved.encounter_greeting,
    resolved.is_outdoor,
    resolved.rain_fallback_location_key,
    resolved.rain_fallback_activity,
    resolved.rain_fallback_greeting,
    resolved.source_type,
    resolved.variant_key,
    resolved.variant_weight
  FROM (
    SELECT DISTINCT requested.character_id
    FROM pg_catalog.unnest(
      CASE
        WHEN p_character_ids IS NOT NULL
          AND pg_catalog.cardinality(p_character_ids) BETWEEN 1 AND 10
        THEN p_character_ids
        ELSE ARRAY[]::uuid[]
      END
    ) AS requested(character_id)
    WHERE requested.character_id IS NOT NULL
  ) AS requested
  JOIN public.characters c ON c.id = requested.character_id
  CROSS JOIN LATERAL public.resolve_encounter_character_schedule_internal(
    c.id,
    (SELECT auth.uid()),
    NULL,
    pg_catalog.now(),
    false
  ) AS resolved
  JOIN public.character_schedules s ON s.id = resolved.schedule_id
  WHERE p_character_ids IS NOT NULL
    AND pg_catalog.cardinality(p_character_ids) BETWEEN 1 AND 10
    AND c.visibility = 'public'
    AND c.review_status = 'approved'
    AND c.rights_confirmed IS TRUE
    AND c.deleted_at IS NULL
  ORDER BY c.id, resolved.priority DESC, resolved.start_time;
$function$
;

DO $encounter_readonly_acl$
DECLARE
  v_internal oid := pg_catalog.to_regprocedure('public.resolve_encounter_character_schedule_internal(uuid,uuid,text,timestamptz,boolean)');
BEGIN
  IF v_internal IS NULL THEN
    RAISE EXCEPTION 'read-only Encounter resolver helper is missing';
  END IF;
  IF pg_catalog.has_function_privilege('anon', v_internal, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', v_internal, 'EXECUTE') THEN
    RAISE EXCEPTION 'internal Encounter resolver must not be executable by public roles';
  END IF;
  IF NOT pg_catalog.has_function_privilege('service_role', v_internal, 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must retain internal Encounter resolver access';
  END IF;
  IF pg_catalog.strpos(
       pg_catalog.pg_get_functiondef('public.get_encounter_character_schedules_with_scene(uuid[])'::regprocedure),
       'resolve_encounter_character_schedule_internal'
     ) = 0
     OR pg_catalog.strpos(
       pg_catalog.pg_get_functiondef('public.get_encounter_character_schedules_with_scene(uuid[])'::regprocedure),
       'false'
     ) = 0 THEN
    RAISE EXCEPTION 'public map wrapper must use the non-persisting resolver path';
  END IF;
  IF pg_catalog.strpos(
       pg_catalog.pg_get_functiondef('public.resolve_encounter_character_schedule(uuid,uuid,text,timestamptz)'::regprocedure),
       'true'
     ) = 0 THEN
    RAISE EXCEPTION 'trusted compatibility resolver must retain decision persistence';
  END IF;
END;
$encounter_readonly_acl$;

COMMIT;
