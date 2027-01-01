-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261212010059 guard_background_workers_for_pending_account_deletion
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

CREATE OR REPLACE FUNCTION public.account_is_active_for_user(p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT p_user_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id)
    AND NOT EXISTS (SELECT 1 FROM public.account_deletion_requests r WHERE r.user_id = p_user_id);
$function$;
REVOKE ALL ON FUNCTION public.account_is_active_for_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_is_active_for_user(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.character_profile_source_payload(p_character_id uuid, p_author_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_payload jsonb;
BEGIN
  IF NOT public.account_is_active_for_user(p_author_id) THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object(
    'characters.name', COALESCE(c.name, ''),
    'characters.gender', COALESCE(c.gender, ''),
    'characters.age', COALESCE(c.age::text, ''),
    'characters.intro', COALESCE(c.intro, ''),
    'characters.race', COALESCE(c.race, ''),
    'characters.style', COALESCE(c.style, ''),
    'character_private_info.private_info', COALESCE(pi.private_info, ''),
    'character_private_info.personality_profile.coreTraits', to_jsonb(COALESCE(pi.personality_profile ->> 'coreTraits', '')),
    'character_private_info.personality_profile.values', to_jsonb(COALESCE(pi.personality_profile ->> 'values', '')),
    'character_private_info.personality_profile.speechStyle', to_jsonb(COALESCE(pi.personality_profile ->> 'speechStyle', '')),
    'character_private_info.personality_profile.behaviorRules', to_jsonb(COALESCE(pi.personality_profile ->> 'behaviorRules', '')),
    'character_private_info.personality_profile.likes', to_jsonb(COALESCE(pi.personality_profile ->> 'likes', '')),
    'character_private_info.personality_profile.dislikes', to_jsonb(COALESCE(pi.personality_profile ->> 'dislikes', '')),
    'character_private_info.personality_profile.boundaries', to_jsonb(COALESCE(pi.personality_profile ->> 'boundaries', '')),
    'character_private_info.personality_profile.relationshipPacing', to_jsonb(COALESCE(pi.personality_profile ->> 'relationshipPacing', '')),
    'character_private_info.personality_profile.occupation', to_jsonb(COALESCE(pi.personality_profile ->> 'occupation', ''))
  )
  INTO v_payload
  FROM public.characters c
  LEFT JOIN public.character_private_info pi
    ON pi.character_id = c.id AND pi.author_id = c.author_id
  WHERE c.id = p_character_id
    AND c.author_id = p_author_id
    AND c.deleted_at IS NULL;

  IF v_payload IS NOT NULL AND octet_length(v_payload::text) > 65536 THEN
    RETURN jsonb_build_object('__profile_source_error', 'source_payload_too_large');
  END IF;
  RETURN v_payload;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_character_profile_organization_jobs(p_limit integer DEFAULT 1)
 RETURNS TABLE(character_id uuid, author_id uuid, source_hash text, lease_token uuid, lease_generation bigint, lease_expires_at timestamp with time zone, source_payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5 THEN
    RAISE EXCEPTION 'invalid_claim_limit' USING ERRCODE = '22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(748293, 20261107) THEN RETURN; END IF;

  UPDATE public.character_profile_organization_jobs AS expired_job
  SET status = 'failed', lease_token = NULL, lease_expires_at = NULL,
      lease_source_hash = NULL,
      last_error_code = 'worker_lease_expired_manual_retry', updated_at = now()
  WHERE expired_job.status = 'processing' AND expired_job.lease_expires_at <= now();

  IF EXISTS (
    SELECT 1 FROM public.character_profile_organization_jobs AS active_job
    WHERE active_job.status = 'processing' AND active_job.lease_expires_at > now()
  ) THEN RETURN; END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT j.character_id FROM public.character_profile_organization_jobs j
    WHERE j.status = 'pending' AND j.available_at <= now()
      AND public.account_is_active_for_user(j.author_id) IS TRUE
    ORDER BY j.available_at, j.created_at FOR UPDATE SKIP LOCKED LIMIT p_limit
  ), claimed AS (
    UPDATE public.character_profile_organization_jobs j
    SET status = 'processing', lease_token = gen_random_uuid(),
        lease_generation = j.lease_generation + 1,
        -- Ten-minute recovery lease, not a ten-minute provider request timeout.
        lease_expires_at = now() + interval '10 minutes',
        lease_source_hash = j.source_hash, updated_at = now()
    FROM candidates c WHERE j.character_id = c.character_id
    RETURNING j.character_id, j.author_id, j.source_hash,
      j.lease_token, j.lease_generation, j.lease_expires_at
  )
  SELECT c.character_id, c.author_id, c.source_hash, c.lease_token,
    c.lease_generation, c.lease_expires_at,
    public.character_profile_source_payload(c.character_id, c.author_id)
  FROM claimed c;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_next_encounter_character_profile_job(p_author_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_character_id uuid;
  v_character_name text;
  v_payload jsonb;
  v_hash text;
  v_profile jsonb;
  v_job public.character_profile_organization_jobs%ROWTYPE;
  v_lease uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_author_id IS NULL THEN
    RAISE EXCEPTION 'author_id_required' USING ERRCODE = '22023';
  END IF;

  IF NOT public.account_is_active_for_user(p_author_id) THEN
    RETURN jsonb_build_object('status', 'account_deletion_pending');
  END IF;
  -- Share the same serialization lock as the existing global worker. This keeps
  -- manual and future scheduled Profile generation from claiming concurrently.
  IF NOT pg_try_advisory_xact_lock(748293, 20261107) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.character_profile_organization_jobs j
    WHERE j.status = 'processing'
      AND j.lease_expires_at > now()
  ) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  -- The Profile step always targets the exact next pending public character
  -- that the manual Encounter schedule step will claim.
  v_payload := public.get_next_encounter_schedule_character_for_author(p_author_id);
  IF v_payload IS NOT NULL THEN
    v_character_id := (v_payload ->> 'character_id')::uuid;
    v_character_name := COALESCE(v_payload ->> 'character_name', '角色');
  END IF;

  IF v_character_id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_pending_schedule_jobs');
  END IF;

  v_payload := public.character_profile_source_payload(v_character_id, p_author_id);
  IF v_payload IS NULL THEN
    RETURN jsonb_build_object('status', 'profile_source_unavailable');
  END IF;
  v_hash := encode(extensions.digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex');

  SELECT p.profile INTO v_profile
  FROM public.character_profile_organization p
  WHERE p.character_id = v_character_id
    AND p.author_id = p_author_id
    AND p.source_hash = v_hash;

  IF v_profile IS NOT NULL
     AND v_profile ->> 'schema_version' = '1.1'
     AND (CASE
       WHEN jsonb_typeof(v_profile -> 'life_context') = 'object' THEN
         (v_profile -> 'life_context') ?& ARRAY[
           'work_environment', 'residence_environment', 'daily_routines',
           'interests_and_leisure', 'social_circles', 'recurring_places',
           'environmental_constraints'
         ]
         AND (SELECT count(*) FROM jsonb_object_keys(v_profile -> 'life_context')) = 7
       ELSE false
     END) THEN
    UPDATE public.character_profile_organization_jobs
    SET status = 'completed',
        source_hash = v_hash,
        lease_token = NULL,
        lease_expires_at = NULL,
        lease_source_hash = NULL,
        last_error_code = NULL,
        completed_at = COALESCE(completed_at, now()),
        updated_at = now()
    WHERE character_id = v_character_id
      AND author_id = p_author_id;
    RETURN jsonb_build_object(
      'status', 'already_completed',
      'character_id', v_character_id,
      'character_name', v_character_name,
      'profile', v_profile
    );
  END IF;

  INSERT INTO public.character_profile_organization_jobs (
    character_id, author_id, source_hash, status, attempt_count,
    available_at, lease_token, lease_expires_at, lease_source_hash,
    last_error_code, lease_generation, completed_at, updated_at
  ) VALUES (
    v_character_id, p_author_id, v_hash, 'pending', 0,
    now(), NULL, NULL, NULL, NULL, 0, NULL, now()
  )
  ON CONFLICT (character_id) DO NOTHING;

  SELECT * INTO v_job
  FROM public.character_profile_organization_jobs
  WHERE character_id = v_character_id
    AND author_id = p_author_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'profile_job_unavailable');
  END IF;

  IF v_job.source_hash IS DISTINCT FROM v_hash THEN
    UPDATE public.character_profile_organization_jobs
    SET source_hash = v_hash,
        status = 'pending',
        attempt_count = 0,
        available_at = now(),
        lease_token = NULL,
        lease_expires_at = NULL,
        lease_source_hash = NULL,
        last_error_code = NULL,
        lease_generation = lease_generation + 1,
        completed_at = NULL,
        updated_at = now()
    WHERE character_id = v_character_id;
    SELECT * INTO v_job
    FROM public.character_profile_organization_jobs
    WHERE character_id = v_character_id
    FOR UPDATE;
  END IF;

  IF v_job.status = 'processing' AND v_job.lease_expires_at > now() THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  IF v_job.status = 'completed' THEN
    UPDATE public.character_profile_organization_jobs
    SET status = 'pending',
        attempt_count = 0,
        available_at = now(),
        lease_token = NULL,
        lease_expires_at = NULL,
        lease_source_hash = NULL,
        last_error_code = 'profile_schema_refresh_required',
        completed_at = NULL,
        updated_at = now()
    WHERE character_id = v_character_id;
    SELECT * INTO v_job
    FROM public.character_profile_organization_jobs
    WHERE character_id = v_character_id
    FOR UPDATE;
  END IF;

  -- Ambiguous/terminal failures are not retried by opening the panel or refreshing.
  -- A separate explicit recovery action can be added after reviewing the audit row.
  IF v_job.status = 'failed' THEN
    RETURN jsonb_build_object(
      'status', 'failed',
      'character_id', v_character_id,
      'character_name', v_character_name,
      'error_code', v_job.last_error_code
    );
  END IF;

  IF v_job.status = 'processing' AND v_job.lease_expires_at <= now() THEN
    UPDATE public.character_profile_organization_jobs
    SET status = 'failed',
        lease_token = NULL,
        lease_expires_at = NULL,
        lease_source_hash = NULL,
        last_error_code = 'worker_lease_expired_manual_retry',
        updated_at = now()
    WHERE character_id = v_character_id;
    RETURN jsonb_build_object(
      'status', 'failed',
      'character_id', v_character_id,
      'character_name', v_character_name,
      'error_code', 'worker_lease_expired_manual_retry'
    );
  END IF;

  IF v_job.status <> 'pending' THEN
    RETURN jsonb_build_object('status', 'not_ready', 'job_status', v_job.status);
  END IF;

  IF v_job.available_at > now() THEN
    RETURN jsonb_build_object('status', 'waiting', 'available_at', v_job.available_at);
  END IF;

  UPDATE public.character_profile_organization_jobs
  SET status = 'processing',
      lease_token = gen_random_uuid(),
      lease_generation = lease_generation + 1,
      lease_expires_at = now() + interval '3 minutes',
      lease_source_hash = v_hash,
      last_error_code = NULL,
      updated_at = now()
  WHERE character_id = v_character_id
  RETURNING * INTO v_job;

  v_lease := v_job.lease_token;
  RETURN jsonb_build_object(
    'status', 'claimed',
    'character_id', v_character_id,
    'character_name', v_character_name,
    'item', jsonb_build_object(
      'character_id', v_character_id,
      'author_id', p_author_id,
      'source_hash', v_hash,
      'lease_token', v_lease,
      'lease_generation', v_job.lease_generation,
      'lease_expires_at', v_job.lease_expires_at,
      'source_payload', v_payload
    )
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_next_encounter_schedule_character_for_author(p_author_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'character_id', j.character_id,
    'character_name', c.name
  )
  FROM public.encounter_schedule_generation_jobs j
  JOIN public.characters c ON c.id = j.character_id
  WHERE j.author_id = p_author_id
    AND public.account_is_active_for_user(p_author_id) IS TRUE
    AND c.author_id = p_author_id
    AND j.status = 'pending'
    AND c.visibility = 'public'
    AND c.review_status = 'approved'
    AND c.rights_confirmed IS TRUE
    AND c.deleted_at IS NULL
  ORDER BY j.queued_at, j.character_id
  LIMIT 1;
$function$
;

CREATE OR REPLACE FUNCTION public.get_character_ai_profile_for_chat(p_character_id uuid, p_author_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_payload jsonb;
  v_hash text;
  v_profile jsonb;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.account_is_active_for_user(p_author_id) THEN
    RETURN NULL;
  END IF;
  v_payload := public.character_profile_source_payload(p_character_id, p_author_id);
  IF v_payload IS NULL THEN RETURN NULL; END IF;
  v_hash := encode(extensions.digest(convert_to(public.character_profile_source_hash_payload(v_payload)::text, 'UTF8'), 'sha256'), 'hex');

  SELECT p.profile INTO v_profile
  FROM public.character_profile_organization p
  WHERE p.character_id = p_character_id
    AND p.author_id = p_author_id
    AND p.source_hash = v_hash;

  RETURN v_profile;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.complete_character_profile_organization_job(p_character_id uuid, p_lease_token uuid, p_lease_generation bigint, p_source_hash text, p_profile jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_job public.character_profile_organization_jobs%ROWTYPE;
  v_current_payload jsonb;
  v_current_hash text;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_profile) <> 'object'
     OR octet_length(p_profile::text) > 49152
     OR p_source_hash IS NULL
     OR char_length(p_source_hash) <> 64
     OR p_source_hash ~ '[^0-9a-f]' THEN
    RAISE EXCEPTION 'invalid_profile_payload' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job
  FROM public.character_profile_organization_jobs
  WHERE character_id = p_character_id
  FOR UPDATE;

  IF NOT FOUND OR v_job.status <> 'processing'
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_generation IS DISTINCT FROM p_lease_generation
     OR v_job.lease_expires_at <= now()
     OR v_job.lease_source_hash IS DISTINCT FROM p_source_hash THEN
    RETURN 'lease_lost';
  END IF;

  IF NOT public.account_is_active_for_user(v_job.author_id) THEN
    UPDATE public.character_profile_organization_jobs
    SET status = 'pending', available_at = pg_catalog.clock_timestamp() + interval '5 minutes',
        lease_token = NULL, lease_expires_at = NULL, lease_source_hash = NULL,
        last_error_code = 'account_deletion_pending', updated_at = pg_catalog.clock_timestamp()
    WHERE character_id = p_character_id;
    RETURN 'account_deletion_pending';
  END IF;

  v_current_payload := public.character_profile_source_payload(v_job.character_id, v_job.author_id);
  IF v_current_payload IS NULL THEN
    DELETE FROM public.character_profile_organization_jobs WHERE character_id = p_character_id;
    DELETE FROM public.character_profile_organization WHERE character_id = p_character_id;
    RETURN 'character_deleted';
  END IF;
  v_current_hash := encode(extensions.digest(convert_to(public.character_profile_source_hash_payload(v_current_payload)::text, 'UTF8'), 'sha256'), 'hex');

  IF v_current_hash IS DISTINCT FROM p_source_hash THEN
    UPDATE public.character_profile_organization_jobs
    SET source_hash = v_current_hash, status = 'pending', attempt_count = 0,
        available_at = now(), lease_token = NULL, lease_expires_at = NULL,
        lease_source_hash = NULL, last_error_code = 'stale_source',
        lease_generation = lease_generation + 1,
        updated_at = now()
    WHERE character_id = p_character_id;
    RETURN 'stale_source';
  END IF;

  INSERT INTO public.character_profile_organization (
    character_id, author_id, source_hash, model, profile, generated_at, updated_at
  ) VALUES (
    v_job.character_id, v_job.author_id, p_source_hash,
    'deepseek/deepseek-v4-flash-20260423', p_profile, now(), now()
  )
  ON CONFLICT (character_id) DO UPDATE SET
    author_id = EXCLUDED.author_id,
    source_hash = EXCLUDED.source_hash,
    model = EXCLUDED.model,
    profile = EXCLUDED.profile,
    generated_at = now(),
    updated_at = now();

  UPDATE public.character_profile_organization_jobs
  SET source_hash = p_source_hash, status = 'completed',
      lease_token = NULL, lease_expires_at = NULL, lease_source_hash = NULL,
      last_error_code = NULL, completed_at = now(), updated_at = now()
  WHERE character_id = p_character_id;

  RETURN 'completed';
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fail_character_profile_organization_job(p_character_id uuid, p_lease_token uuid, p_lease_generation bigint, p_error_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_job public.character_profile_organization_jobs%ROWTYPE;
  v_attempt integer;
  v_terminal boolean;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_job
  FROM public.character_profile_organization_jobs
  WHERE character_id = p_character_id
  FOR UPDATE;

  IF NOT FOUND OR v_job.status <> 'processing'
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_generation IS DISTINCT FROM p_lease_generation
     OR v_job.lease_expires_at <= now() THEN
    RETURN 'lease_lost';
  END IF;

  IF NOT public.account_is_active_for_user(v_job.author_id) THEN
    UPDATE public.character_profile_organization_jobs
    SET status = 'pending', available_at = pg_catalog.clock_timestamp() + interval '5 minutes',
        lease_token = NULL, lease_expires_at = NULL, lease_source_hash = NULL,
        last_error_code = 'account_deletion_pending', updated_at = pg_catalog.clock_timestamp()
    WHERE character_id = p_character_id;
    RETURN 'account_deletion_pending';
  END IF;

  v_attempt := v_job.attempt_count + 1;
  v_terminal := COALESCE(p_error_code, '') IN (
    'provider_request_timeout',
    'provider_outcome_unknown',
    'provider_response_too_large',
    'profile_persistence_failed_after_generation',
    'worker_lease_expired_manual_retry',
    'model_content_missing',
    'model_json_invalid'
  ) OR COALESCE(p_error_code, '') LIKE 'source_%'
    OR COALESCE(p_error_code, '') LIKE 'profile_schema_invalid_%';

  UPDATE public.character_profile_organization_jobs
  SET attempt_count = v_attempt,
      status = CASE WHEN v_terminal OR v_attempt >= 5 THEN 'failed' ELSE 'pending' END,
      available_at = CASE
        WHEN v_terminal THEN now()
        ELSE now() + make_interval(secs => LEAST(3600, 30 * power(2, v_attempt - 1))::integer)
      END,
      lease_token = NULL,
      lease_expires_at = NULL,
      lease_source_hash = NULL,
      last_error_code = left(regexp_replace(COALESCE(p_error_code, 'worker_failed'), '[^a-zA-Z0-9:_-]', '', 'g'), 100),
      updated_at = now()
  WHERE character_id = p_character_id;

  -- Unknown provider outcomes are terminal for automatic retries: retrying
  -- could charge twice if the provider completed after our request timed out.
  RETURN CASE WHEN v_terminal OR v_attempt >= 5 THEN 'failed' ELSE 'retry_scheduled' END;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.encounter_schedule_source_payload(p_character_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT pg_catalog.jsonb_build_object(
    'schedule_schema_version', 'poyozz-encounter-schedule-v11-worldview-tags-construction-2026-11-24',
    'character_id', c.id::text,
    'author_id', c.author_id::text,
    'visibility', c.visibility,
    'review_status', c.review_status,
    'rights_confirmed', c.rights_confirmed,
    'deleted_at', c.deleted_at,
    'name', c.name,
    'title', COALESCE(c.title, ''),
    'intro', COALESCE(c.intro, ''),
    'race', COALESCE(c.race, ''),
    'style', COALESCE(c.style, ''),
    'gender', COALESCE(c.gender, ''),
    'age', COALESCE(c.age::text, ''),
    'tags', COALESCE(pg_catalog.to_jsonb(c.tags), '[]'::jsonb),
    'worldview_tags', COALESCE(pg_catalog.to_jsonb(c.worldview_tags), '[]'::jsonb),
    'occupation', COALESCE(c.personality_profile ->> 'occupation', ''),
    'world_era', pg_catalog.concat_ws(' ', c.intro, c.race, c.style),
    'modern_setting_compatible',
      pg_catalog.concat_ws(' ', c.intro, COALESCE(d.description, ''), p.private_info, c.personality_profile::text)
      ~ '(現代世界|現代背景|現代都市|現代社會|現代生活|當代|財閥|企業集團|集團總裁|總裁夫人|企業|公司|商業盟約|慈善晚宴|時尚雜誌|名媛|豪門|媒體|智慧型手機|手機通訊|社群媒體|網路平台|科技業|捷運|地鐵|高鐵|信用卡|電子商務|藝術工作室|私人美術館|男公關|牛郎|夜生活|地下樂團|Live[[:space:]-]*House|Livehouse|公寓|出租屋|VIP|黑卡)',
    'time_travel_explicit',
      pg_catalog.concat_ws(' ', c.intro, COALESCE(d.description, ''), p.private_info, c.personality_profile::text)
      ~ '(穿越到現代|穿越至現代|來到現代|時空旅行到現代|穿越現代)',
    'schedule_description', COALESCE(d.description, ''),
    'existing_author_schedules', COALESCE((
      SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'weekday', s.weekday,
          'day_type', s.day_type,
          'start_time', pg_catalog.to_char(s.start_time, 'HH24:MI'),
          'end_time', pg_catalog.to_char(s.end_time, 'HH24:MI'),
          'location_key', s.location_key,
          'activity', s.activity
        )
        ORDER BY s.priority DESC, s.start_time
      )
      FROM public.character_schedules s
      WHERE s.character_id = c.id
        AND s.source_type = 'manual'
        AND s.is_active IS TRUE
    ), '[]'::jsonb),
    'private_info', COALESCE(p.private_info, ''),
    'personality_profile', COALESCE(c.personality_profile, '{}'::jsonb)
  )
  FROM public.characters c
  LEFT JOIN public.character_schedule_descriptions d
    ON d.character_id = c.id AND d.author_id = c.author_id
  LEFT JOIN public.character_private_info p
    ON p.character_id = c.id AND p.author_id = c.author_id
  WHERE c.id = p_character_id
    AND c.visibility = 'public'
    AND c.review_status = 'approved'
    AND c.rights_confirmed IS TRUE
    AND c.deleted_at IS NULL
    AND public.account_is_active_for_user(c.author_id) IS TRUE
$function$
;

CREATE OR REPLACE FUNCTION public.claim_encounter_schedule_batch(p_limit integer DEFAULT 2147483647, p_force boolean DEFAULT false, p_actor_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_limit integer := GREATEST(COALESCE(p_limit, 2147483647), 1);
  v_pending_count integer := 0;
  v_oldest timestamptz;
  v_last_completed timestamptz;
  v_lease uuid := gen_random_uuid();
  v_batch uuid;
  v_ids uuid[];
  v_characters jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_force IS TRUE AND p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'manual_actor_required' USING ERRCODE = '22023';
  END IF;
  IF p_force IS TRUE AND NOT public.account_is_active_for_user(p_actor_user_id) THEN
    RETURN pg_catalog.jsonb_build_object('status', 'account_deletion_pending');
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('poyozz_encounter_schedule_batch')::bigint);

  UPDATE public.encounter_schedule_generation_jobs
  SET status = 'needs_reconciliation',
      available_at = v_now + interval '6 hours',
      lease_token = NULL,
      lease_expires_at = NULL,
      last_error_code = 'worker_lease_expired',
      updated_at = v_now
  WHERE status = 'processing'
    AND lease_expires_at IS NOT NULL
    AND lease_expires_at < v_now
    AND (p_force IS NOT TRUE OR author_id = p_actor_user_id);

  UPDATE public.encounter_schedule_batch_runs
  SET status = 'needs_reconciliation',
      failure_code = COALESCE(failure_code, 'worker_lease_expired'),
      updated_at = v_now
  WHERE status = 'processing'
    AND started_at < v_now - interval '20 minutes'
    AND (p_force IS NOT TRUE OR actor_user_id = p_actor_user_id);

  SELECT COUNT(DISTINCT j.character_id), MIN(j.queued_at)
  INTO v_pending_count, v_oldest
  FROM public.encounter_schedule_generation_jobs j
  JOIN public.characters c ON c.id = j.character_id
  LEFT JOIN public.character_schedule_descriptions d
    ON d.character_id = j.character_id AND d.author_id = j.author_id
  WHERE j.status IN ('pending', 'failed', 'needs_reconciliation')
    AND (p_force IS NOT TRUE OR j.author_id = p_actor_user_id)
    AND (p_force IS TRUE OR j.available_at <= v_now)
    AND c.author_id = j.author_id
    AND c.visibility = 'public'
    AND c.review_status = 'approved'
    AND c.rights_confirmed IS TRUE
    AND c.deleted_at IS NULL
      AND public.account_is_active_for_user(j.author_id) IS TRUE;

  IF p_force IS NOT TRUE THEN
    IF v_pending_count < 10
       AND (v_oldest IS NULL OR v_oldest > v_now - interval '24 hours') THEN
      RETURN pg_catalog.jsonb_build_object(
        'status', 'waiting_threshold',
        'pending_character_count', v_pending_count,
        'oldest_queued_at', v_oldest
      );
    END IF;

    SELECT MAX(b.completed_at) INTO v_last_completed
    FROM public.encounter_schedule_batch_runs b
    WHERE b.status = 'completed'
      AND b.completed_at IS NOT NULL;

    IF v_last_completed IS NOT NULL
       AND v_last_completed > v_now - interval '6 hours' THEN
      RETURN pg_catalog.jsonb_build_object(
        'status', 'cooldown',
        'pending_character_count', v_pending_count,
        'next_eligible_at', v_last_completed + interval '6 hours'
      );
    END IF;
  END IF;

  WITH candidates AS (
    SELECT j.character_id
    FROM public.encounter_schedule_generation_jobs j
    JOIN public.characters c ON c.id = j.character_id
    LEFT JOIN public.character_schedule_descriptions d
      ON d.character_id = j.character_id AND d.author_id = j.author_id
    WHERE j.status IN ('pending', 'failed', 'needs_reconciliation')
      AND (p_force IS NOT TRUE OR j.author_id = p_actor_user_id)
      AND (p_force IS TRUE OR j.available_at <= v_now)
      AND (p_force IS TRUE OR j.attempt_count < 3 OR j.status = 'needs_reconciliation')
      AND c.author_id = j.author_id
      AND c.visibility = 'public'
      AND c.review_status = 'approved'
      AND c.rights_confirmed IS TRUE
      AND c.deleted_at IS NULL
      AND public.account_is_active_for_user(j.author_id) IS TRUE
    ORDER BY CASE j.status WHEN 'pending' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END, j.queued_at, j.character_id
    LIMIT v_limit
    FOR UPDATE OF j SKIP LOCKED
  ),
  claimed AS (
    UPDATE public.encounter_schedule_generation_jobs j
    SET status = 'processing',
        lease_token = v_lease,
        lease_expires_at = v_now + interval '20 minutes',
        lease_generation = j.lease_generation + 1,
        attempt_count = j.attempt_count + 1,
        updated_at = v_now
    FROM candidates c
    WHERE j.character_id = c.character_id
    RETURNING j.character_id
  )
  SELECT pg_catalog.array_agg(character_id ORDER BY character_id)
  INTO v_ids
  FROM claimed;

  IF EXISTS (SELECT 1 FROM public.encounter_schedule_generation_jobs j WHERE j.character_id = ANY(v_ids) AND NOT public.account_is_active_for_user(j.author_id)) THEN
    UPDATE public.encounter_schedule_generation_jobs j
    SET status = 'pending', available_at = v_now + interval '5 minutes',
        lease_token = NULL, lease_expires_at = NULL,
        last_error_code = 'account_deletion_pending', updated_at = v_now
    WHERE j.character_id = ANY(v_ids) AND NOT public.account_is_active_for_user(j.author_id);
    RETURN pg_catalog.jsonb_build_object('status', 'account_deletion_pending');
  END IF;

  IF COALESCE(pg_catalog.cardinality(v_ids), 0) = 0 THEN
    RETURN pg_catalog.jsonb_build_object('status', 'no_pending_jobs', 'pending_character_count', v_pending_count);
  END IF;

  INSERT INTO public.encounter_schedule_batch_runs (
    lease_token, status, character_ids, actor_user_id, is_manual, started_at, updated_at
  ) VALUES (
    v_lease, 'processing', v_ids, p_actor_user_id, p_force IS TRUE, v_now, v_now
  )
  RETURNING id INTO v_batch;

  SELECT pg_catalog.jsonb_agg(
    public.encounter_schedule_source_payload(x.character_id) ||
    pg_catalog.jsonb_build_object('worldview_review_decision', j.worldview_review_decision)
  )
  INTO v_characters
  FROM pg_catalog.unnest(v_ids) AS x(character_id)
  JOIN public.encounter_schedule_generation_jobs j ON j.character_id = x.character_id;

  IF EXISTS (SELECT 1 FROM public.encounter_schedule_generation_jobs j WHERE j.character_id = ANY(v_ids) AND NOT public.account_is_active_for_user(j.author_id)) THEN
    UPDATE public.encounter_schedule_generation_jobs j
    SET status = 'pending', available_at = v_now + interval '5 minutes',
        lease_token = NULL, lease_expires_at = NULL,
        last_error_code = 'account_deletion_pending', updated_at = v_now
    WHERE j.character_id = ANY(v_ids) AND NOT public.account_is_active_for_user(j.author_id);
    UPDATE public.encounter_schedule_batch_runs
    SET status = 'failed', failure_code = 'account_deletion_pending', completed_at = v_now, updated_at = v_now
    WHERE id = v_batch;
    RETURN pg_catalog.jsonb_build_object('status', 'account_deletion_pending');
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'claimed',
    'batch_id', v_batch,
    'lease_token', v_lease,
    'characters', COALESCE(v_characters, '[]'::jsonb)
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_encounter_schedule_repair(p_original_batch_id uuid, p_character_id uuid, p_actor_user_id uuid, p_expected_source_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_original public.encounter_schedule_batch_runs%ROWTYPE;
  v_job public.encounter_schedule_generation_jobs%ROWTYPE;
  v_source jsonb;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_lease uuid := gen_random_uuid();
  v_batch uuid;
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.account_is_active_for_user(p_actor_user_id) THEN
    RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_original
  FROM public.encounter_schedule_batch_runs b
  WHERE b.id = p_original_batch_id
    AND b.is_manual IS TRUE
    AND b.actor_user_id = p_actor_user_id
    AND p_character_id = ANY(b.character_ids)
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'schedule_repair_original_batch_not_found' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_job
  FROM public.encounter_schedule_generation_jobs j
  WHERE j.character_id = p_character_id
    AND j.status IN ('failed', 'needs_reconciliation')
    AND j.source_hash = p_expected_source_hash
    AND j.last_completed_source_hash IS DISTINCT FROM p_expected_source_hash
    AND NOT EXISTS (
      SELECT 1
      FROM public.character_schedules s
      WHERE s.character_id = j.character_id
        AND s.source_type = 'ai'
        AND s.is_active IS TRUE
    )
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'schedule_repair_job_not_failed_or_source_changed' USING ERRCODE = '40001';
  END IF;

  IF NOT public.account_is_active_for_user(v_job.author_id) THEN
    RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE = '42501';
  END IF;

  v_source := public.encounter_schedule_source_payload(p_character_id);
  IF v_source IS NULL OR pg_catalog.md5(v_source::text) IS DISTINCT FROM v_job.source_hash THEN
    RAISE EXCEPTION 'schedule_repair_source_changed_or_ineligible' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.encounter_schedule_batch_runs (
    lease_token, status, character_ids, actor_user_id, is_manual, started_at, updated_at
  ) VALUES (
    v_lease, 'processing', ARRAY[p_character_id], p_actor_user_id, true, v_now, v_now
  )
  RETURNING id INTO v_batch;

  UPDATE public.encounter_schedule_generation_jobs
  SET status = 'processing',
      lease_token = v_lease,
      lease_expires_at = v_now + interval '20 minutes',
      lease_generation = lease_generation + 1,
      updated_at = v_now
  WHERE character_id = p_character_id;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'claimed',
    'batch_id', v_batch,
    'lease_token', v_lease
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.publish_encounter_schedule_batch(p_batch_id uuid, p_lease_token uuid, p_characters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_batch public.encounter_schedule_batch_runs%ROWTYPE;
  v_item jsonb;
  v_variant jsonb;
  v_slot jsonb;
  v_special_event jsonb;
  v_special_slot jsonb;
  v_special_event_key text;
  v_special_event_name text;
  v_character_id uuid;
  v_job public.encounter_schedule_generation_jobs%ROWTYPE;
  v_source jsonb;
  v_current_hash text;
  v_placement text;
  v_greeting_pool jsonb;
  v_day_type text;
  v_published integer := 0;
  v_unplaced integer := 0;
  v_skipped integer := 0;
  v_output_count integer := 0;
  v_option_index integer := 0;
  v_option_weight integer := 0;
  v_option_weight_total integer := 0;
  v_block_start time;
  v_block_end time;
  v_previous_block_start time;
  v_multi_option_hours integer := 0;
  v_remaining_count integer := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_characters) <> 'array' THEN
    RAISE EXCEPTION 'schedule_batch_output_must_be_array' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_batch
  FROM public.encounter_schedule_batch_runs b
  WHERE b.id = p_batch_id AND b.lease_token = p_lease_token AND b.status = 'processing'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'schedule_batch_lease_not_found' USING ERRCODE = '40001';
  END IF;

  SELECT COUNT(*) INTO v_output_count FROM jsonb_array_elements(p_characters);
  IF v_output_count < 1 OR v_output_count > pg_catalog.cardinality(v_batch.character_ids) THEN
    RAISE EXCEPTION 'schedule_batch_character_count_invalid' USING ERRCODE = '22023';
  END IF;

  IF (
    SELECT COUNT(DISTINCT value->>'character_id')
    FROM jsonb_array_elements(p_characters)
  ) <> v_output_count THEN
    RAISE EXCEPTION 'schedule_batch_duplicate_character' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_characters)
  LOOP
    v_character_id := (v_item->>'character_id')::uuid;
    IF NOT (v_character_id = ANY(v_batch.character_ids)) THEN
      RAISE EXCEPTION 'schedule_batch_contains_unclaimed_character' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_job
    FROM public.encounter_schedule_generation_jobs j
    WHERE j.character_id = v_character_id
      AND j.lease_token = p_lease_token
      AND j.status = 'processing'
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'schedule_character_lease_mismatch' USING ERRCODE = '40001';
    END IF;

    IF NOT public.account_is_active_for_user(v_job.author_id) THEN
      UPDATE public.encounter_schedule_generation_jobs
      SET status = 'pending', available_at = pg_catalog.clock_timestamp() + interval '5 minutes',
          lease_token = NULL, lease_expires_at = NULL,
          last_error_code = 'account_deletion_pending', updated_at = pg_catalog.clock_timestamp()
      WHERE character_id = v_character_id;
      IF pg_catalog.to_regclass('public.encounter_schedule_generation_outputs') IS NOT NULL THEN
        EXECUTE $scrub$
          UPDATE public.encounter_schedule_generation_outputs
          SET raw_response_text = NULL, raw_response_body = NULL,
              raw_output_truncated = false, response_body_truncated = false,
              usage = '{}'::jsonb, status = 'cancelled',
              failure_code = 'account_deletion_pending', validation_errors = '[]'::jsonb,
              removed_at = COALESCE(removed_at, pg_catalog.clock_timestamp()),
              removed_by = COALESCE(removed_by, $3)
          WHERE batch_id = $1 AND character_id = $2
        $scrub$ USING p_batch_id, v_character_id, v_job.author_id;
      END IF;
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_source := public.encounter_schedule_source_payload(v_character_id);
    IF v_source IS NULL THEN
      UPDATE public.encounter_schedule_generation_jobs
      SET status = 'cancelled', lease_token = NULL, lease_expires_at = NULL,
          last_error_code = 'character_no_longer_public', updated_at = pg_catalog.clock_timestamp()
      WHERE character_id = v_character_id;
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_current_hash := pg_catalog.md5(v_source::text);
    IF v_current_hash IS DISTINCT FROM v_job.source_hash THEN
      UPDATE public.encounter_schedule_generation_jobs
      SET source_hash = v_current_hash, status = 'pending',
          worldview_review_decision = NULL, worldview_reviewed_by = NULL, worldview_reviewed_at = NULL,
          queued_at = pg_catalog.clock_timestamp(), available_at = pg_catalog.clock_timestamp(),
          lease_token = NULL, lease_expires_at = NULL,
          lease_generation = lease_generation + 1, attempt_count = 0,
          last_error_code = 'source_changed_during_generation', updated_at = pg_catalog.clock_timestamp()
      WHERE character_id = v_character_id;
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_placement := v_item->>'placement';
    IF v_placement = 'needs_review' THEN
      -- Preserve existing schedules and greeting data while the author/admin reviews worldview.
      UPDATE public.encounter_schedule_generation_jobs
      SET status = 'needs_review', lease_token = NULL, lease_expires_at = NULL,
          last_error_code = 'worldview_manual_review_required', updated_at = pg_catalog.clock_timestamp()
      WHERE character_id = v_character_id;
      CONTINUE;
    END IF;
    IF v_placement = 'no_matching_location' THEN
      IF jsonb_typeof(v_item->'special_events') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'unplaced_character_special_events_must_be_empty' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(v_item->'special_events') <> 0 THEN
        RAISE EXCEPTION 'unplaced_character_special_events_must_be_empty' USING ERRCODE = '22023';
      END IF;
      

      

      UPDATE public.encounter_schedule_generation_jobs
      SET status = 'completed', last_completed_source_hash = v_job.source_hash,
          completed_at = pg_catalog.clock_timestamp(), lease_token = NULL, lease_expires_at = NULL,
          last_error_code = NULL, updated_at = pg_catalog.clock_timestamp()
      WHERE character_id = v_character_id;
      v_unplaced := v_unplaced + 1;
      CONTINUE;
    END IF;

    IF v_placement <> 'modern_map' THEN
      RAISE EXCEPTION 'schedule_placement_invalid' USING ERRCODE = '22023';
    END IF;

    DELETE FROM public.encounter_character_greeting_pools WHERE character_id = v_character_id;

    

    FOREACH v_day_type IN ARRAY ARRAY['weekday', 'holiday']::text[]
    LOOP
      IF jsonb_typeof(v_item->'variants'->v_day_type) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'schedule_hourly_blocks_invalid' USING ERRCODE = '22023';
      END IF;
      v_previous_block_start := NULL;
      v_multi_option_hours := 0;
      FOR v_variant IN SELECT value FROM jsonb_array_elements(v_item->'variants'->v_day_type)
      LOOP
        UPDATE public.character_schedules
        SET is_active = false, updated_at = pg_catalog.clock_timestamp()
        WHERE character_id = v_character_id
          AND source_type = 'ai'
          AND is_active IS TRUE
          AND day_type = v_day_type
          AND start_time = (v_variant->>'start_time')::time
          AND end_time = (v_variant->>'end_time')::time;
        IF jsonb_typeof(v_variant) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'schedule_hourly_block_shape_invalid' USING ERRCODE = '22023';
        END IF;
        IF (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(v_variant)) <> 3
           OR COALESCE(v_variant->>'start_time', '') !~ '^([01][0-9]|2[0-3]):00$'
           OR COALESCE(v_variant->>'end_time', '') !~ '^([01][0-9]|2[0-3]):00$' THEN
          RAISE EXCEPTION 'schedule_hourly_block_shape_invalid' USING ERRCODE = '22023';
        END IF;

        v_block_start := (v_variant->>'start_time')::time;
        v_block_end := (v_variant->>'end_time')::time;
        IF v_block_end <> (v_block_start + interval '1 hour')::time THEN
          RAISE EXCEPTION 'schedule_hourly_block_must_be_exactly_one_hour' USING ERRCODE = '22023';
        END IF;
        IF v_previous_block_start IS NOT NULL AND v_block_start <= v_previous_block_start THEN
          RAISE EXCEPTION 'schedule_hourly_blocks_overlap_or_unsorted' USING ERRCODE = '22023';
        END IF;
        v_previous_block_start := v_block_start;

        IF jsonb_typeof(v_variant->'options') IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'schedule_hourly_options_count_invalid' USING ERRCODE = '22023';
        END IF;
        IF jsonb_array_length(v_variant->'options') NOT BETWEEN 1 AND 3 THEN
          RAISE EXCEPTION 'schedule_hourly_options_count_invalid' USING ERRCODE = '22023';
        END IF;
        IF jsonb_array_length(v_variant->'options') >= 2 THEN
          v_multi_option_hours := v_multi_option_hours + 1;
        END IF;

        v_option_index := 0;
        v_option_weight_total := 0;
        FOR v_slot IN SELECT value FROM jsonb_array_elements(v_variant->'options')
        LOOP
          v_option_index := v_option_index + 1;
          IF jsonb_typeof(v_slot) IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'schedule_hourly_option_object_invalid' USING ERRCODE = '22023';
          END IF;
          IF (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(v_slot)) <> 11
             OR v_slot->>'option_key' IS DISTINCT FROM ('option_' || v_option_index::text)
             OR COALESCE(v_slot->>'weight', '') !~ '^[0-9]{1,3}$' THEN
            RAISE EXCEPTION 'schedule_hourly_option_contract_invalid' USING ERRCODE = '22023';
          END IF;

          v_option_weight := (v_slot->>'weight')::integer;
          IF v_option_weight NOT BETWEEN 1 AND 100
             OR (
               NULLIF(v_slot->>'location_key', '') IS NOT NULL
               AND NULLIF(v_slot->>'location_key', '') NOT IN (
                 'airport', 'commercial', 'night-bar', 'live-house', 'apartment', 'department-store', 'bookstore', 'cafe', 'park', 'shopping-street', 'night-market', 'restaurant', 'university', 'hospital', 'gym', 'cinema', 'museum', 'hotel', 'train-station', 'library', 'theater', 'art-gallery', 'community-center', 'music-studio', 'bakery', 'coworking-space', 'waterfront', 'luxury-apartment', 'convenience-store', 'private-club'
               )
             )
             OR pg_catalog.char_length(pg_catalog.regexp_replace(pg_catalog.btrim(COALESCE(v_slot->>'location_description', '')), '[[:space:]]', '', 'g')) NOT BETWEEN 1 AND 20
             OR char_length(COALESCE(v_slot->>'scene_description', '')) NOT BETWEEN 8 AND 500
             OR char_length(COALESCE(v_slot->>'activity', '')) NOT BETWEEN 8 AND 30

             OR jsonb_typeof(v_slot->'is_outdoor') IS DISTINCT FROM 'boolean' THEN
            RAISE EXCEPTION 'schedule_hourly_option_invalid' USING ERRCODE = '22023';
          END IF;

          v_option_weight_total := v_option_weight_total + v_option_weight;
          INSERT INTO public.character_schedules (
            character_id, weekday, day_type, start_time, end_time,
            location_key, location_description, activity, scene_description,
            priority, is_active, source_type, variant_key, variant_weight,
            encounter_greeting, is_outdoor, rain_fallback_location_key,
            rain_fallback_activity, rain_fallback_greeting, batch_id, source_hash
          ) VALUES (
            v_character_id, NULL, v_day_type, v_block_start, v_block_end,
            NULLIF(v_slot->>'location_key', ''), v_slot->>'location_description',
            v_slot->>'activity', v_slot->>'scene_description',
            50, true, 'ai', v_slot->>'option_key', v_option_weight,
            v_slot->>'encounter_greeting', (v_slot->>'is_outdoor')::boolean,
            NULLIF(v_slot->>'rain_fallback_location_key', ''),
            NULLIF(v_slot->>'rain_fallback_activity', ''),
            NULLIF(v_slot->>'rain_fallback_greeting', ''),
            p_batch_id, v_job.source_hash
          );
        END LOOP;

        IF v_option_weight_total <> 100 THEN
          RAISE EXCEPTION 'schedule_hourly_option_weights_must_sum_100' USING ERRCODE = '22023';
        END IF;
      END LOOP;
    END LOOP;

    IF jsonb_typeof(v_item->'special_events') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'schedule_special_events_invalid' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(v_item->'special_events') > 4 THEN
      RAISE EXCEPTION 'schedule_special_events_invalid' USING ERRCODE = '22023';
    END IF;

    IF (
      SELECT COUNT(DISTINCT event.value->>'event_key')
      FROM jsonb_array_elements(v_item->'special_events') AS event(value)
    ) <> jsonb_array_length(v_item->'special_events') THEN
      RAISE EXCEPTION 'schedule_special_event_duplicate' USING ERRCODE = '22023';
    END IF;

    FOR v_special_event IN
      SELECT value FROM jsonb_array_elements(v_item->'special_events')
    LOOP
      v_special_event_key := v_special_event->>'event_key';
      v_special_event_name := pg_catalog.btrim(COALESCE(v_special_event->>'event_name', ''));
      IF COALESCE(v_special_event_key, '') NOT IN ('taiwan_public_holiday', 'lunar_new_year', 'valentines_day', 'christmas')
         OR pg_catalog.char_length(v_special_event_name) NOT BETWEEN 1 AND 40
         OR jsonb_typeof(v_special_event->'slots') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'schedule_special_event_shape_invalid' USING ERRCODE = '22023';
      END IF;
      IF jsonb_array_length(v_special_event->'slots') NOT BETWEEN 1 AND 4 THEN
        RAISE EXCEPTION 'schedule_special_event_shape_invalid' USING ERRCODE = '22023';
      END IF;

      FOR v_special_slot IN
        SELECT value FROM jsonb_array_elements(v_special_event->'slots')
      LOOP
        IF COALESCE(v_special_slot->>'start_time', '') !~ '^([01][0-9]|2[0-3]):00$'
           OR COALESCE(v_special_slot->>'end_time', '') !~ '^([01][0-9]|2[0-3]):00$'
           OR v_special_slot->>'start_time' = v_special_slot->>'end_time'
           OR (
             NULLIF(v_special_slot->>'location_key', '') IS NOT NULL
             AND NULLIF(v_special_slot->>'location_key', '') NOT IN (
               'airport', 'commercial', 'night-bar', 'live-house', 'apartment', 'department-store', 'bookstore', 'cafe', 'park', 'shopping-street', 'night-market', 'restaurant', 'university', 'hospital', 'gym', 'cinema', 'museum', 'hotel', 'train-station', 'library', 'theater', 'art-gallery', 'community-center', 'music-studio', 'bakery', 'coworking-space', 'waterfront', 'luxury-apartment', 'convenience-store', 'private-club'
             )
           )
           OR pg_catalog.char_length(COALESCE(v_special_slot->>'location_description', '')) NOT BETWEEN 1 AND 120
           OR pg_catalog.char_length(COALESCE(v_special_slot->>'scene_description', '')) NOT BETWEEN 8 AND 500
           OR pg_catalog.char_length(COALESCE(v_special_slot->>'activity', '')) NOT BETWEEN 1 AND 200
           OR pg_catalog.char_length(COALESCE(v_special_slot->>'encounter_greeting', '')) NOT BETWEEN 150 AND 300
           OR jsonb_typeof(v_special_slot->'is_outdoor') IS DISTINCT FROM 'boolean' THEN
          RAISE EXCEPTION 'schedule_special_event_slot_invalid' USING ERRCODE = '22023';
        END IF;
      END LOOP;

      FOR v_special_slot IN
        SELECT value FROM jsonb_array_elements(v_special_event->'slots')
      LOOP
        UPDATE public.character_schedules
        SET is_active = false, updated_at = pg_catalog.clock_timestamp()
        WHERE character_id = v_character_id
          AND source_type = 'ai'
          AND is_active IS TRUE
          AND special_event_key = v_special_event_key
          AND start_time = (v_special_slot->>'start_time')::time
          AND end_time = (v_special_slot->>'end_time')::time;
        INSERT INTO public.character_schedules (
          character_id, weekday, day_type, start_time, end_time, location_key, location_description, activity, scene_description,
          priority, is_active, source_type, variant_key, variant_weight, special_event_key,
          encounter_greeting, is_outdoor, rain_fallback_location_key,
          rain_fallback_activity, rain_fallback_greeting, batch_id, source_hash
        ) VALUES (
          v_character_id, NULL, 'any',
          (v_special_slot->>'start_time')::time, (v_special_slot->>'end_time')::time,
          v_special_slot->>'location_key', NULLIF(v_special_slot->>'location_description', ''), v_special_slot->>'activity',
          v_special_slot->>'scene_description', 60, true, 'ai', 'special', 100, v_special_event_key,
          v_special_slot->>'encounter_greeting', (v_special_slot->>'is_outdoor')::boolean,
          NULLIF(v_special_slot->>'rain_fallback_location_key', ''),
          NULLIF(v_special_slot->>'rain_fallback_activity', ''),
          NULLIF(v_special_slot->>'rain_fallback_greeting', ''),
          p_batch_id, v_job.source_hash
        );
      END LOOP;
    END LOOP;



    UPDATE public.encounter_schedule_generation_jobs
    SET status = 'completed', last_completed_source_hash = v_job.source_hash,
        completed_at = pg_catalog.clock_timestamp(), lease_token = NULL, lease_expires_at = NULL,
        last_error_code = NULL, updated_at = pg_catalog.clock_timestamp()
    WHERE character_id = v_character_id;
    v_published := v_published + 1;
  END LOOP;

  SELECT pg_catalog.count(*)::integer INTO v_remaining_count
  FROM public.encounter_schedule_generation_jobs j
  WHERE j.character_id = ANY(v_batch.character_ids)
    AND j.lease_token = p_lease_token
    AND j.status = 'processing';

  IF v_remaining_count = 0 THEN
    UPDATE public.encounter_schedule_batch_runs
    SET status = 'completed', completed_at = pg_catalog.clock_timestamp(),
        published_character_count = published_character_count + v_published,
        unplaced_character_count = unplaced_character_count + v_unplaced,
        skipped_character_count = skipped_character_count + v_skipped,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_batch_id;
  ELSE
    UPDATE public.encounter_schedule_batch_runs
    SET published_character_count = published_character_count + v_published,
        unplaced_character_count = unplaced_character_count + v_unplaced,
        skipped_character_count = skipped_character_count + v_skipped,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_batch_id;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'status', CASE WHEN v_remaining_count = 0 THEN 'completed' ELSE 'partial' END,
    'published_character_count', v_published,
    'unplaced_character_count', v_unplaced,
    'skipped_private_character_count', v_skipped,
    'remaining_character_count', v_remaining_count
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fail_encounter_schedule_batch(p_batch_id uuid, p_lease_token uuid, p_failure_code text, p_retryable boolean DEFAULT false, p_ambiguous boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_batch public.encounter_schedule_batch_runs%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_batch
  FROM public.encounter_schedule_batch_runs b
  WHERE b.id = p_batch_id
    AND b.lease_token = p_lease_token
    AND b.status = 'processing'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.encounter_schedule_generation_jobs j
  SET status = CASE
        WHEN NOT public.account_is_active_for_user(j.author_id) THEN 'pending'
        WHEN p_ambiguous IS TRUE THEN 'needs_reconciliation'
        WHEN p_retryable IS TRUE AND j.attempt_count < 3 THEN 'pending'
        ELSE 'failed'
      END,
      available_at = CASE
        WHEN NOT public.account_is_active_for_user(j.author_id) THEN pg_catalog.clock_timestamp() + interval '5 minutes'
        WHEN p_ambiguous IS TRUE THEN pg_catalog.clock_timestamp() + interval '6 hours'
        WHEN p_retryable IS TRUE AND j.attempt_count < 3
          THEN pg_catalog.clock_timestamp() + (interval '15 minutes' * GREATEST(j.attempt_count, 1))
        ELSE pg_catalog.clock_timestamp() + interval '24 hours'
      END,
      lease_token = NULL,
      lease_expires_at = NULL,
      last_error_code = CASE
        WHEN NOT public.account_is_active_for_user(j.author_id) THEN 'account_deletion_pending'
        ELSE LEFT(COALESCE(p_failure_code, 'unknown'), 100)
      END,
      updated_at = pg_catalog.clock_timestamp()
  WHERE j.character_id = ANY(v_batch.character_ids)
    AND j.lease_token = p_lease_token
    AND j.status = 'processing';

  IF pg_catalog.to_regclass('public.encounter_schedule_generation_outputs') IS NOT NULL THEN
    EXECUTE $scrub$
      UPDATE public.encounter_schedule_generation_outputs o
      SET raw_response_text = NULL, raw_response_body = NULL,
          raw_output_truncated = false, response_body_truncated = false,
          usage = '{}'::jsonb, status = 'cancelled',
          failure_code = 'account_deletion_pending', validation_errors = '[]'::jsonb,
          removed_at = COALESCE(o.removed_at, pg_catalog.clock_timestamp()),
          removed_by = COALESCE(o.removed_by, j.author_id)
      FROM public.encounter_schedule_generation_jobs j
      WHERE o.batch_id = $1 AND o.character_id = j.character_id
        AND j.character_id = ANY($2)
        AND NOT public.account_is_active_for_user(j.author_id)
    $scrub$ USING p_batch_id, v_batch.character_ids;
  END IF;

  UPDATE public.encounter_schedule_batch_runs
  SET status = CASE WHEN p_ambiguous IS TRUE THEN 'needs_reconciliation' ELSE 'failed' END,
      failure_code = LEFT(COALESCE(p_failure_code, 'unknown'), 100),
      completed_at = pg_catalog.clock_timestamp(),
      updated_at = pg_catalog.clock_timestamp()
  WHERE id = p_batch_id;

  RETURN true;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.enqueue_encounter_schedule_generation_internal(p_character_id uuid, p_author_source_update boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_author_id uuid;
  v_source jsonb;
  v_hash text;
  v_status text;
  v_existing_hash text;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_has_active_schedule boolean := false;
BEGIN
  SELECT c.author_id INTO v_author_id FROM public.characters c WHERE c.id = p_character_id;
  IF NOT public.account_is_active_for_user(v_author_id) THEN
    RETURN pg_catalog.jsonb_build_object('status', 'account_deletion_pending');
  END IF;
  v_source := public.encounter_schedule_source_payload(p_character_id);

  IF v_source IS NULL THEN
    UPDATE public.encounter_schedule_generation_jobs
    SET status = 'cancelled', lease_token = NULL, lease_expires_at = NULL,
        worldview_review_decision = NULL, worldview_reviewed_by = NULL, worldview_reviewed_at = NULL,
        last_error_code = 'character_not_public_or_schedule_missing',
        updated_at = v_now
    WHERE character_id = p_character_id;

    UPDATE public.character_schedules
    SET is_active = false, updated_at = v_now
    WHERE character_id = p_character_id AND source_type = 'ai' AND is_active IS TRUE;

    RETURN pg_catalog.jsonb_build_object('status', 'not_eligible');
  END IF;

  v_hash := pg_catalog.md5(v_source::text);

  SELECT EXISTS (
    SELECT 1
    FROM public.character_schedules s
    WHERE s.character_id = p_character_id
      AND s.is_active IS TRUE
  ) INTO v_has_active_schedule;

  SELECT j.source_hash, j.status
  INTO v_existing_hash, v_status
  FROM public.encounter_schedule_generation_jobs j
  WHERE j.character_id = p_character_id
  FOR UPDATE;

  -- Existing schedules are authoritative during routine batch scans. Only a
  -- source change caused by an author save may schedule a replacement run.
  IF v_has_active_schedule AND p_author_source_update IS NOT TRUE THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', COALESCE(v_status, 'existing_schedules_preserved'),
      'skipped_existing_schedules', true,
      'ai_called', false
    );
  END IF;

  -- Do not enqueue a no-op save. A genuine source hash change is required.
  IF v_has_active_schedule
     AND p_author_source_update IS TRUE
     AND v_existing_hash IS NOT DISTINCT FROM v_hash THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', COALESCE(v_status, 'unchanged'),
      'skipped_unchanged_author_source', true,
      'ai_called', false
    );
  END IF;

  INSERT INTO public.encounter_schedule_generation_jobs (
    character_id, author_id, source_hash, status, queued_at, available_at,
    attempt_count, lease_token, lease_expires_at, lease_generation,
    last_error_code, completed_at, updated_at
  ) VALUES (
    p_character_id, (v_source->>'author_id')::uuid, v_hash, 'pending',
    v_now, v_now, 0, NULL, NULL, 1, NULL, NULL, v_now
  )
  ON CONFLICT (character_id) DO UPDATE
  SET author_id = EXCLUDED.author_id,
      source_hash = EXCLUDED.source_hash,
      worldview_review_decision = CASE WHEN public.encounter_schedule_generation_jobs.source_hash IS DISTINCT FROM EXCLUDED.source_hash THEN NULL ELSE public.encounter_schedule_generation_jobs.worldview_review_decision END,
      worldview_reviewed_by = CASE WHEN public.encounter_schedule_generation_jobs.source_hash IS DISTINCT FROM EXCLUDED.source_hash THEN NULL ELSE public.encounter_schedule_generation_jobs.worldview_reviewed_by END,
      worldview_reviewed_at = CASE WHEN public.encounter_schedule_generation_jobs.source_hash IS DISTINCT FROM EXCLUDED.source_hash THEN NULL ELSE public.encounter_schedule_generation_jobs.worldview_reviewed_at END,
      status = 'pending',
      queued_at = CASE
        WHEN public.encounter_schedule_generation_jobs.status IN
          ('pending', 'processing', 'failed', 'needs_reconciliation')
          THEN public.encounter_schedule_generation_jobs.queued_at
        ELSE v_now
      END,
      available_at = v_now,
      attempt_count = 0,
      lease_token = NULL,
      lease_expires_at = NULL,
      lease_generation = public.encounter_schedule_generation_jobs.lease_generation + 1,
      last_error_code = NULL,
      completed_at = NULL,
      updated_at = v_now
  WHERE (
      public.encounter_schedule_generation_jobs.status <> 'cancelled'
      AND public.encounter_schedule_generation_jobs.source_hash IS DISTINCT FROM EXCLUDED.source_hash
    )
     OR (
       public.encounter_schedule_generation_jobs.status = 'cancelled'
       AND public.encounter_schedule_generation_jobs.last_error_code IS DISTINCT FROM 'invalid_provider_response'
       AND public.encounter_schedule_generation_jobs.last_error_code IS DISTINCT FROM 'manual_cancelled_no_retry'
     )
  RETURNING status INTO v_status;

  IF v_status IS NULL THEN
    SELECT status INTO v_status
    FROM public.encounter_schedule_generation_jobs
    WHERE character_id = p_character_id;
  END IF;

  RETURN pg_catalog.jsonb_build_object('status', COALESCE(v_status, 'pending'));
END;
$function$
;
