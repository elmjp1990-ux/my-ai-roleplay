BEGIN;

-- Freeze author-managed character child rows and author RPC writes while account deletion is pending.

-- Existing permissive ownership/visibility policies remain unchanged; restrictive policies add an AND gate.

DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'character_private_info'
      AND c.relkind = 'r'
  ) THEN
    RAISE EXCEPTION 'required table public.character_private_info is missing';
  END IF;
END;
$policy$;

DROP POLICY IF EXISTS account_must_be_active
  ON public.character_private_info;
CREATE POLICY account_must_be_active
  ON public.character_private_info
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.account_is_active())
  WITH CHECK (public.account_is_active());

DROP POLICY IF EXISTS account_must_be_active
  ON public.character_schedules;
CREATE POLICY account_must_be_active
  ON public.character_schedules
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.account_is_active())
  WITH CHECK (public.account_is_active());

DROP POLICY IF EXISTS account_must_be_active
  ON public.character_schedule_descriptions;
CREATE POLICY account_must_be_active
  ON public.character_schedule_descriptions
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.account_is_active())
  WITH CHECK (public.account_is_active());

DROP POLICY IF EXISTS account_must_be_active
  ON public.character_illustrations;
CREATE POLICY account_must_be_active
  ON public.character_illustrations
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.account_is_active())
  WITH CHECK (public.account_is_active());

-- No policy is added to character_comments or character_comment_likes here:
-- those are player-authored social records, not author-owned character settings.
-- Their deletion/anonymization policy is separate from character retention.


CREATE OR REPLACE FUNCTION public.replace_character_schedules_from_editor(p_character_id uuid, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_updated integer := 0;
  v_inserted integer := 0;
  v_deleted integer := 0;
  v_total integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '42501';
  END IF;
  IF public.account_is_active() IS NOT TRUE THEN
    RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE = '42501';
  END IF;

  IF p_character_id IS NULL OR pg_catalog.jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'schedule_payload_must_be_array';
  END IF;

  IF pg_catalog.jsonb_array_length(p_rows) < 1
     OR pg_catalog.jsonb_array_length(p_rows) > 500 THEN
    RAISE EXCEPTION 'schedule_row_count_out_of_range';
  END IF;

  PERFORM 1
  FROM public.characters c
  WHERE c.id = p_character_id
    AND c.author_id = (SELECT auth.uid())
    AND c.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'character_not_found_or_not_authorized';
  END IF;

  DROP TABLE IF EXISTS pg_temp.poyozz_schedule_editor_input;
  CREATE TEMP TABLE poyozz_schedule_editor_input (
    weekday smallint,
    day_type text NOT NULL,
    start_time time NOT NULL,
    end_time time NOT NULL,
    location_key text,
    location_description text NOT NULL DEFAULT '',
    activity text NOT NULL,
    scene_description text NOT NULL DEFAULT '',
    priority smallint NOT NULL DEFAULT 0,
    is_active boolean NOT NULL DEFAULT true,
    variant_key text NOT NULL,
    variant_weight smallint NOT NULL DEFAULT 100,
    special_event_key text,
    encounter_greeting text NOT NULL DEFAULT '',
    is_outdoor boolean NOT NULL DEFAULT false,
    rain_fallback_location_key text,
    rain_fallback_activity text,
    rain_fallback_greeting text,
    existing_id uuid
  ) ON COMMIT DROP;

  INSERT INTO pg_temp.poyozz_schedule_editor_input (
    weekday, day_type, start_time, end_time, location_key,
    location_description, activity, scene_description, priority,
    is_active, variant_key, variant_weight, special_event_key,
    encounter_greeting, is_outdoor, rain_fallback_location_key,
    rain_fallback_activity, rain_fallback_greeting
  )
  SELECT
    r.weekday,
    COALESCE(NULLIF(r.day_type, ''), 'any'),
    r.start_time,
    r.end_time,
    r.location_key,
    COALESCE(r.location_description, ''),
    r.activity,
    COALESCE(r.scene_description, ''),
    COALESCE(r.priority, 0),
    COALESCE(r.is_active, true),
    COALESCE(NULLIF(r.variant_key, ''), 'primary'),
    COALESCE(r.variant_weight, 100),
    r.special_event_key,
    COALESCE(r.encounter_greeting, ''),
    COALESCE(r.is_outdoor, false),
    r.rain_fallback_location_key,
    r.rain_fallback_activity,
    r.rain_fallback_greeting
  FROM pg_catalog.jsonb_to_recordset(p_rows) AS r(
    weekday smallint,
    day_type text,
    start_time time,
    end_time time,
    location_key text,
    location_description text,
    activity text,
    scene_description text,
    priority smallint,
    is_active boolean,
    variant_key text,
    variant_weight smallint,
    special_event_key text,
    encounter_greeting text,
    is_outdoor boolean,
    rain_fallback_location_key text,
    rain_fallback_activity text,
    rain_fallback_greeting text
  );

  SELECT count(*) INTO v_total
  FROM pg_temp.poyozz_schedule_editor_input;

  IF EXISTS (
    SELECT 1
    FROM pg_temp.poyozz_schedule_editor_input
    WHERE pg_catalog.btrim(activity) = ''
       OR start_time = end_time
       OR day_type NOT IN ('weekday', 'holiday', 'any')
       OR pg_catalog.char_length(activity) > 200
       OR pg_catalog.char_length(location_description) > 120
       OR pg_catalog.char_length(scene_description) > 500
  ) THEN
    RAISE EXCEPTION 'schedule_row_validation_failed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_temp.poyozz_schedule_editor_input
    GROUP BY day_type, start_time, end_time, variant_key, special_event_key
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'duplicate_schedule_slot_variant';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.character_schedules s
    WHERE s.character_id = p_character_id
      AND s.is_active IS TRUE
    GROUP BY s.day_type, s.start_time, s.end_time, s.variant_key, s.special_event_key
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'existing_schedule_slot_variant_not_unique';
  END IF;

  UPDATE pg_temp.poyozz_schedule_editor_input i
  SET existing_id = s.id
  FROM public.character_schedules s
  WHERE s.character_id = p_character_id
    AND s.is_active IS TRUE
    AND s.day_type = i.day_type
    AND s.start_time = i.start_time
    AND s.end_time = i.end_time
    AND s.variant_key = i.variant_key
    AND s.special_event_key IS NOT DISTINCT FROM i.special_event_key;

  UPDATE public.character_schedules s
  SET
    weekday = i.weekday,
    day_type = i.day_type,
    start_time = i.start_time,
    end_time = i.end_time,
    location_key = i.location_key,
    location_description = i.location_description,
    activity = i.activity,
    scene_description = i.scene_description,
    priority = i.priority,
    is_active = i.is_active,
    source_type = 'manual',
    variant_key = i.variant_key,
    variant_weight = i.variant_weight,
    special_event_key = i.special_event_key,
    encounter_greeting = i.encounter_greeting,
    is_outdoor = i.is_outdoor,
    rain_fallback_location_key = i.rain_fallback_location_key,
    rain_fallback_activity = i.rain_fallback_activity,
    rain_fallback_greeting = i.rain_fallback_greeting,
    updated_at = pg_catalog.clock_timestamp()
  FROM pg_temp.poyozz_schedule_editor_input i
  WHERE i.existing_id = s.id
    AND s.character_id = p_character_id
    AND ROW(
      s.weekday, s.day_type, s.start_time, s.end_time, s.location_key,
      s.location_description, s.activity, s.scene_description, s.priority,
      s.is_active, s.variant_key, s.variant_weight, s.special_event_key,
      COALESCE(s.encounter_greeting, ''), s.is_outdoor, s.rain_fallback_location_key,
      s.rain_fallback_activity, s.rain_fallback_greeting
    ) IS DISTINCT FROM ROW(
      i.weekday, i.day_type, i.start_time, i.end_time, i.location_key,
      i.location_description, i.activity, i.scene_description, i.priority,
      i.is_active, i.variant_key, i.variant_weight, i.special_event_key,
      i.encounter_greeting, i.is_outdoor, i.rain_fallback_location_key,
      i.rain_fallback_activity, i.rain_fallback_greeting
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO public.character_schedules (
    character_id, weekday, day_type, start_time, end_time, location_key,
    location_description, activity, scene_description, priority, is_active,
    source_type, variant_key, variant_weight, special_event_key,
    encounter_greeting, is_outdoor, rain_fallback_location_key,
    rain_fallback_activity, rain_fallback_greeting
  )
  SELECT
    p_character_id, i.weekday, i.day_type, i.start_time, i.end_time,
    i.location_key, i.location_description, i.activity, i.scene_description,
    i.priority, i.is_active, 'manual', i.variant_key, i.variant_weight,
    i.special_event_key, i.encounter_greeting, i.is_outdoor,
    i.rain_fallback_location_key, i.rain_fallback_activity,
    i.rain_fallback_greeting
  FROM pg_temp.poyozz_schedule_editor_input i
  WHERE i.existing_id IS NULL;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  DELETE FROM public.character_schedules s
  WHERE s.character_id = p_character_id
    AND s.is_active IS TRUE
    AND NOT EXISTS (
      SELECT 1
      FROM pg_temp.poyozz_schedule_editor_input i
      WHERE i.existing_id = s.id
    );

  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object(
    'updated', v_updated,
    'inserted', v_inserted,
    'deleted', v_deleted,
    'total', v_total
  );
END;
$function$
;

REVOKE ALL ON FUNCTION public.replace_character_schedules_from_editor(uuid, jsonb) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.replace_character_schedules_from_editor(uuid, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enqueue_character_profile_organization(p_character_id uuid, p_source_changed boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_author_id uuid := auth.uid();
  v_payload jsonb;
  v_hash text;
  v_job public.character_profile_organization_jobs%ROWTYPE;
BEGIN
  IF v_author_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '42501';
  END IF;

  IF public.account_is_active() IS NOT TRUE THEN
    RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE = '42501';
  END IF;

  IF public.account_is_active() IS NOT TRUE THEN
    RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE = '42501';
  END IF;

  v_payload := public.character_profile_source_payload(p_character_id, v_author_id);
  IF v_payload IS NULL THEN
    RAISE EXCEPTION 'character_not_owned_or_deleted' USING ERRCODE = '42501';
  END IF;

  v_hash := encode(extensions.digest(convert_to(public.character_profile_source_hash_payload(v_payload)::text, 'UTF8'), 'sha256'), 'hex');

  -- A save that changed only runtime identity facts must not create a new job.
  -- Preserve any already-existing job unchanged; only a changed profile source
  -- or a changed owner may proceed to the upsert below.
  IF p_source_changed IS NOT TRUE THEN
    SELECT * INTO v_job
    FROM public.character_profile_organization_jobs
    WHERE character_id = p_character_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'status', 'not_enqueued',
        'source_hash', v_hash,
        'lease_generation', NULL,
        'reused_existing_job', false
      );
    END IF;

    IF v_job.author_id = v_author_id THEN
      RETURN jsonb_build_object(
        'status', v_job.status,
        'source_hash', v_job.source_hash,
        'lease_generation', v_job.lease_generation,
        'reused_existing_job', v_job.source_hash = v_hash
          AND v_job.status IN ('pending', 'processing', 'completed')
      );
    END IF;
  END IF;

  INSERT INTO public.character_profile_organization_jobs (
    character_id, author_id, source_hash, status, attempt_count,
    available_at, lease_token, lease_expires_at, last_error_code,
    lease_generation, completed_at, updated_at
  ) VALUES (
    p_character_id, v_author_id, v_hash, 'pending', 0,
    now(), NULL, NULL, NULL, 1, NULL, now()
  )
  ON CONFLICT (character_id) DO UPDATE SET
    author_id = EXCLUDED.author_id,
    source_hash = EXCLUDED.source_hash,
    status = CASE
      WHEN public.character_profile_organization_jobs.status = 'processing'
       AND public.character_profile_organization_jobs.lease_expires_at > now()
      THEN 'processing' ELSE 'pending' END,
    attempt_count = 0,
    available_at = CASE
      WHEN public.character_profile_organization_jobs.status = 'processing'
       AND public.character_profile_organization_jobs.lease_expires_at > now()
      THEN public.character_profile_organization_jobs.available_at ELSE now() END,
    lease_token = CASE
      WHEN public.character_profile_organization_jobs.status = 'processing'
       AND public.character_profile_organization_jobs.lease_expires_at > now()
      THEN public.character_profile_organization_jobs.lease_token ELSE NULL END,
    lease_expires_at = CASE
      WHEN public.character_profile_organization_jobs.status = 'processing'
       AND public.character_profile_organization_jobs.lease_expires_at > now()
      THEN public.character_profile_organization_jobs.lease_expires_at ELSE NULL END,
    lease_source_hash = CASE
      WHEN public.character_profile_organization_jobs.status = 'processing'
       AND public.character_profile_organization_jobs.lease_expires_at > now()
      THEN public.character_profile_organization_jobs.lease_source_hash ELSE NULL END,
    last_error_code = NULL,
    lease_generation = public.character_profile_organization_jobs.lease_generation
      + CASE
          WHEN public.character_profile_organization_jobs.status = 'processing'
           AND public.character_profile_organization_jobs.lease_expires_at > now()
          THEN 0 ELSE 1
        END,
    completed_at = NULL,
    updated_at = now()
  WHERE (COALESCE(p_source_changed, true) IS TRUE
         AND public.character_profile_organization_jobs.source_hash IS DISTINCT FROM EXCLUDED.source_hash)
     OR public.character_profile_organization_jobs.author_id IS DISTINCT FROM EXCLUDED.author_id
     OR (COALESCE(p_source_changed, true) IS TRUE
         AND public.character_profile_organization_jobs.status = 'failed')
     OR (
       public.character_profile_organization_jobs.status = 'completed'
       AND COALESCE(p_source_changed, true) IS TRUE
       AND NOT EXISTS (
         SELECT 1
         FROM public.character_profile_organization p
         WHERE p.character_id = EXCLUDED.character_id
           AND p.author_id = EXCLUDED.author_id
           AND p.source_hash = EXCLUDED.source_hash
           AND p.profile->>'schema_version' = '1.1'
           AND p.profile ? 'life_context'
       )
     )
  RETURNING * INTO v_job;

  IF NOT FOUND THEN
    SELECT * INTO v_job
    FROM public.character_profile_organization_jobs
    WHERE character_id = p_character_id
    FOR UPDATE;
  END IF;

  RETURN jsonb_build_object(
    'status', v_job.status,
    'source_hash', v_job.source_hash,
    'lease_generation', v_job.lease_generation,
    'reused_existing_job', v_job.source_hash = v_hash
      AND v_job.status IN ('pending', 'processing', 'completed')
  );
END;
$function$
;

REVOKE ALL ON FUNCTION public.enqueue_character_profile_organization(uuid, boolean) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.enqueue_character_profile_organization(uuid, boolean) TO authenticated, service_role;

COMMIT;