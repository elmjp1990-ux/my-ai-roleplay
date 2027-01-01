-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234316 20261227180000_proactive_calendar_candidate_scan
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Bounded, deterministic candidate discovery for calendar-driven Story messages.
-- No LLM calls, no notification delivery, and no catch-up: only today's Taiwan event or a due routine check-in is eligible.
BEGIN;

CREATE OR REPLACE FUNCTION public.scan_and_queue_proactive_calendar_jobs(
  p_batch_size integer DEFAULT 100,
  p_calendar_date date DEFAULT (timezone('Asia/Taipei', clock_timestamp()))::date
)
RETURNS TABLE(scanned integer, queued integer, suppressed integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_session record;
  v_affinity integer;
  v_event_key text;
  v_template_key text;
  v_result jsonb;
  v_scanned integer := 0;
  v_queued integer := 0;
  v_suppressed integer := 0;
  v_min_interval interval;
  v_last_proactive_at timestamptz;
  v_idempotency_key text;
  v_existing_template_key text;
BEGIN
  IF COALESCE(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_calendar_date IS NULL OR p_batch_size NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid_proactive_scan_arguments' USING ERRCODE = '22023';
  END IF;

  FOR v_session IN
    SELECT s.id, s.user_id, s.character_id, COALESCE(rs.affinity,0) AS affinity,
           public.proactive_personality_trait_keys(to_jsonb(pi)->'personality_profile') AS personality_traits
    FROM public.chat_sessions s
    LEFT JOIN public.story_relationship_states rs
      ON rs.session_id=s.id AND rs.user_id=s.user_id
    LEFT JOIN public.character_private_info pi
      ON pi.character_id=s.character_id
     AND pi.author_id::text=COALESCE(s.character_snapshot->>'authorId',s.character_snapshot->>'author_id')
    WHERE s.deleted_at IS NULL
      AND s.status = 'active'
      AND s.chat_mode = 'story'
      AND COALESCE(s.session_data->>'archived','false') <> 'true'
      AND NULLIF(s.session_data->>'archivedAt','') IS NULL
      AND COALESCE(s.session_data->>'hidden','false') <> 'true'
      AND NOT EXISTS (
        SELECT 1 FROM public.account_deletion_requests d WHERE d.user_id = s.user_id
      )
    ORDER BY s.updated_at ASC, s.id
    LIMIT p_batch_size
  LOOP
    v_scanned := v_scanned + 1;
    v_event_key := public.resolve_proactive_calendar_event_for_user(v_session.user_id,p_calendar_date);
    -- On ordinary days, use the routine relationship check-in pool.
    -- A matching calendar event takes precedence over the routine template.
    v_event_key := COALESCE(v_event_key,'relationship_checkin');

    -- Story affinity is read from the authoritative per-session relationship row.
    -- Traits are normalized from explicit private profile descriptors; unknown
    -- or missing descriptors safely resolve to neutral.
    v_affinity := LEAST(GREATEST(COALESCE(v_session.affinity,0),-100),100);
    v_min_interval := public.calculate_proactive_message_min_interval(
      v_affinity,COALESCE(v_session.personality_traits,ARRAY['neutral']::text[])
    );

    SELECT max(m.created_at) INTO v_last_proactive_at
    FROM public.chat_messages m
    WHERE m.session_id = v_session.id
      AND m.role = 'assistant'
      AND m.message_source = 'proactive'
      AND m.deleted_at IS NULL;
    IF v_last_proactive_at IS NOT NULL
       AND v_last_proactive_at > clock_timestamp() - v_min_interval THEN
      v_suppressed := v_suppressed + 1;
      CONTINUE;
    END IF;

    -- Compute the stable candidate key before choosing a template. On repeated
    -- scans, reuse the exact template already attached to that idempotent job.
    IF v_event_key = 'relationship_checkin' THEN
      v_idempotency_key := 'routine:' || v_session.id::text || ':' ||
        floor(extract(epoch FROM clock_timestamp()) / extract(epoch FROM v_min_interval))::bigint::text;
    ELSE
      v_idempotency_key := 'calendar:' || v_session.id::text || ':' ||
        v_event_key || ':' || to_char(p_calendar_date,'YYYYMMDD');
    END IF;

    SELECT j.template_key INTO v_existing_template_key
    FROM public.proactive_message_jobs j
    WHERE j.idempotency_key = v_idempotency_key
      AND j.session_id = v_session.id
      AND j.job_kind = 'template';

    IF v_existing_template_key IS NOT NULL THEN
      v_template_key := v_existing_template_key;
    ELSE
      SELECT t.template_key INTO v_template_key
      FROM public.proactive_message_event_templates t
      WHERE t.event_key = v_event_key
        AND t.active
        AND t.affection_min <= v_affinity AND t.affection_max >= v_affinity
        AND NOT EXISTS (
          SELECT 1 FROM public.proactive_message_jobs j
          WHERE j.session_id = v_session.id
            AND j.template_key = t.template_key
            AND j.created_at > clock_timestamp() - interval '180 days'
        )
      ORDER BY random()
      LIMIT 1;
    END IF;

    IF v_template_key IS NULL THEN
      v_suppressed := v_suppressed + 1;
      CONTINUE;
    END IF;

    v_result := public.queue_proactive_message_job(
      v_session.id,v_idempotency_key,'template',v_template_key,clock_timestamp()
    );

    IF v_result->>'status' = 'queued' THEN
      v_queued := v_queued + 1;
    ELSE
      v_suppressed := v_suppressed + 1;
    END IF;
  END LOOP;

  RETURN QUERY SELECT v_scanned,v_queued,v_suppressed;
END;
$function$;

REVOKE ALL ON FUNCTION public.scan_and_queue_proactive_calendar_jobs(integer,date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scan_and_queue_proactive_calendar_jobs(integer,date)
  TO service_role;

COMMENT ON FUNCTION public.scan_and_queue_proactive_calendar_jobs(integer,date) IS
  'Bounded service-only Taiwan-date calendar and routine check-in candidate scan. Uses curated templates, canonical Story affinity with neutral-personality fallback cooldown, queue RPC gates, and daily idempotency. No LLM calls, notifications, catch-up, or automatic scheduling.';

COMMIT;
