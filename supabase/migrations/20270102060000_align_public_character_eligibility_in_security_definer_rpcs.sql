
-- Align public eligibility checks across SECURITY DEFINER RPCs.
-- Owners retain their existing private access paths; public access excludes
-- archived accounts, unapproved characters, and characters without rights confirmation.

CREATE OR REPLACE FUNCTION public.get_character_comments_safe(p_character_id uuid)
RETURNS TABLE(id uuid, character_id uuid, author_id uuid, content text, parent_id uuid, is_whisper boolean, is_deleted boolean, created_at timestamp with time zone, updated_at timestamp with time zone, is_redacted boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH me AS (SELECT auth.uid() AS uid),
  ch AS (
    SELECT c.id, c.author_id AS character_author_id
    FROM public.characters c
    WHERE c.id = p_character_id
      AND (
        c.author_id = (SELECT auth.uid())
        OR (
          c.visibility = 'public'
          AND c.deleted_at IS NULL
          AND c.account_archived_at IS NULL
          AND (
            c.is_nsfw IS NOT TRUE
            OR (
              (SELECT auth.uid()) IS NOT NULL
              AND private.current_user_is_adult()
            )
          )
        )
      )
  ),
  safe_rows AS (
    SELECT
      cm.id, cm.character_id, cm.author_id, cm.content, cm.parent_id,
      cm.is_whisper, cm.is_deleted, cm.created_at, cm.updated_at,
      (
        private.comment_is_whisper_thread(cm.id)
        AND cm.author_id IS DISTINCT FROM me.uid
        AND ch.character_author_id IS DISTINCT FROM me.uid
        AND COALESCE(parent.author_id, cm.author_id) IS DISTINCT FROM me.uid
      ) AS is_redacted
    FROM public.character_comments cm
    JOIN ch ON ch.id = cm.character_id
    CROSS JOIN me
    LEFT JOIN public.character_comments parent ON parent.id = cm.parent_id
    WHERE cm.character_id = p_character_id
  )
  SELECT
    safe_rows.id,
    safe_rows.character_id,
    CASE WHEN safe_rows.is_redacted THEN NULL::uuid ELSE safe_rows.author_id END,
    CASE
      WHEN safe_rows.is_deleted THEN '該筆評論已被刪除'
      WHEN safe_rows.is_redacted THEN '這是一則悄悄話留言'
      ELSE safe_rows.content
    END,
    CASE WHEN safe_rows.is_redacted THEN NULL::uuid ELSE safe_rows.parent_id END,
    safe_rows.is_whisper,
    safe_rows.is_deleted,
    safe_rows.created_at,
    safe_rows.updated_at,
    safe_rows.is_redacted
  FROM safe_rows
  ORDER BY safe_rows.created_at ASC, safe_rows.id ASC;
$function$;

CREATE OR REPLACE FUNCTION public.get_character_comments_safe_page(p_character_id uuid, p_limit integer DEFAULT 10, p_offset integer DEFAULT 0)
RETURNS TABLE(id uuid, character_id uuid, author_id uuid, content text, parent_id uuid, is_whisper boolean, is_deleted boolean, created_at timestamp with time zone, updated_at timestamp with time zone, is_redacted boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH me AS (SELECT auth.uid() AS uid),
  ch AS (
    SELECT c.id, c.author_id AS character_author_id
    FROM public.characters c
    WHERE c.id = p_character_id
      AND (
        c.author_id = (SELECT auth.uid())
        OR (
          c.visibility = 'public'
          AND c.deleted_at IS NULL
          AND c.account_archived_at IS NULL
          AND (
            c.is_nsfw IS NOT TRUE
            OR (
              (SELECT auth.uid()) IS NOT NULL
              AND private.current_user_is_adult()
            )
          )
        )
      )
  ),
  safe_rows AS (
    SELECT
      cm.id, cm.character_id, cm.author_id, cm.content, cm.parent_id,
      cm.is_whisper, cm.is_deleted, cm.created_at, cm.updated_at,
      (
        private.comment_is_whisper_thread(cm.id)
        AND cm.author_id IS DISTINCT FROM me.uid
        AND ch.character_author_id IS DISTINCT FROM me.uid
        AND COALESCE(parent.author_id, cm.author_id) IS DISTINCT FROM me.uid
      ) AS is_redacted
    FROM public.character_comments cm
    JOIN ch ON ch.id = cm.character_id
    CROSS JOIN me
    LEFT JOIN public.character_comments parent ON parent.id = cm.parent_id
    WHERE cm.character_id = p_character_id
  )
  SELECT
    safe_rows.id,
    safe_rows.character_id,
    CASE WHEN safe_rows.is_redacted THEN NULL::uuid ELSE safe_rows.author_id END,
    CASE
      WHEN safe_rows.is_deleted THEN '該筆評論已被刪除'
      WHEN safe_rows.is_redacted THEN '這是一則悄悄話留言'
      ELSE safe_rows.content
    END,
    CASE WHEN safe_rows.is_redacted THEN NULL::uuid ELSE safe_rows.parent_id END,
    safe_rows.is_whisper,
    safe_rows.is_deleted,
    safe_rows.created_at,
    safe_rows.updated_at,
    safe_rows.is_redacted
  FROM safe_rows
  ORDER BY safe_rows.created_at ASC, safe_rows.id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 10), 10))
  OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$function$;

CREATE OR REPLACE FUNCTION public.get_character_turn_counts(p_character_ids uuid[])
RETURNS TABLE(character_id uuid, turn_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH requested AS (
    SELECT DISTINCT unnest(COALESCE(p_character_ids, ARRAY[]::uuid[])) AS character_id
  ),
  allowed AS (
    SELECT c.id AS character_id
    FROM public.characters AS c
    JOIN requested AS r ON r.character_id = c.id
    WHERE (
      c.author_id = (SELECT auth.uid())
      OR (
        c.deleted_at IS NULL
        AND c.account_archived_at IS NULL
        AND c.visibility = 'public'
        AND c.review_status = 'approved'
        AND c.rights_confirmed IS TRUE
        AND (
          c.is_nsfw IS NOT TRUE
          OR ((SELECT auth.uid()) IS NOT NULL AND private.current_user_is_adult())
        )
      )
    )
  ),
  solo_counts AS (
    SELECT s.character_id, pg_catalog.count(m.id)::bigint AS turn_count
    FROM public.chat_sessions AS s
    LEFT JOIN public.chat_messages AS m
      ON m.session_id = s.id
     AND m.role = 'assistant'
     AND m.deleted_at IS NULL
    JOIN allowed AS a ON a.character_id = s.character_id
    WHERE s.deleted_at IS NULL
    GROUP BY s.character_id
  ),
  group_counts AS (
    SELECT gm.character_id, pg_catalog.count(gm.id)::bigint AS turn_count
    FROM public.chat_group_messages AS gm
    JOIN public.chat_groups AS g
      ON g.id = gm.group_id
     AND g.deleted_at IS NULL
    JOIN allowed AS a ON a.character_id = gm.character_id
    WHERE gm.speaker_type = 'character'
      AND gm.deleted_at IS NULL
    GROUP BY gm.character_id
  ),
  archived_counts AS (
    SELECT st.character_id, pg_catalog.sum(st.turn_count)::bigint AS turn_count
    FROM public.chat_deletion_character_turn_stats AS st
    JOIN allowed AS a ON a.character_id = st.character_id
    WHERE (
      (st.resource_type = 'single_session' AND NOT EXISTS (
        SELECT 1 FROM public.chat_sessions AS s
        WHERE s.id = st.resource_id AND s.deleted_at IS NULL
      ))
      OR
      (st.resource_type = 'group' AND NOT EXISTS (
        SELECT 1 FROM public.chat_groups AS g
        WHERE g.id = st.resource_id AND g.deleted_at IS NULL
      ))
    )
    GROUP BY st.character_id
  )
  SELECT
    a.character_id,
    COALESCE(sc.turn_count, 0)
      + COALESCE(gc.turn_count, 0)
      + COALESCE(ac.turn_count, 0) AS turn_count
  FROM allowed AS a
  LEFT JOIN solo_counts AS sc ON sc.character_id = a.character_id
  LEFT JOIN group_counts AS gc ON gc.character_id = a.character_id
  LEFT JOIN archived_counts AS ac ON ac.character_id = a.character_id;
$function$;

CREATE OR REPLACE FUNCTION public.get_encounter_character_schedules(p_character_ids uuid[])
RETURNS TABLE(character_id uuid, weekday smallint, day_type text, start_time time without time zone, end_time time without time zone, location_key text, activity text, priority smallint, encounter_greeting text, is_outdoor boolean, rain_fallback_location_key text, rain_fallback_activity text, rain_fallback_greeting text, source_type text, variant_key text, variant_weight smallint)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    c.id, resolved.weekday, resolved.day_type, resolved.start_time, resolved.end_time,
    resolved.location_key, resolved.activity, resolved.priority, resolved.encounter_greeting,
    resolved.is_outdoor, resolved.rain_fallback_location_key, resolved.rain_fallback_activity,
    resolved.rain_fallback_greeting, resolved.source_type, resolved.variant_key, resolved.variant_weight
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
    c.id, (SELECT auth.uid()), NULL, pg_catalog.now(), false
  ) AS resolved
  WHERE p_character_ids IS NOT NULL
    AND pg_catalog.cardinality(p_character_ids) BETWEEN 1 AND 10
    AND c.visibility = 'public'
    AND c.review_status = 'approved'
    AND c.rights_confirmed IS TRUE
    AND c.deleted_at IS NULL
    AND c.account_archived_at IS NULL
  ORDER BY c.id, resolved.priority DESC, resolved.start_time;
$function$;

CREATE OR REPLACE FUNCTION public.get_encounter_character_schedules_with_scene(p_character_ids uuid[])
RETURNS TABLE(character_id uuid, weekday smallint, day_type text, start_time time without time zone, end_time time without time zone, location_key text, activity text, scene_description text, priority smallint, encounter_greeting text, is_outdoor boolean, rain_fallback_location_key text, rain_fallback_activity text, rain_fallback_greeting text, source_type text, variant_key text, variant_weight smallint)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    c.id, resolved.weekday, resolved.day_type, resolved.start_time, resolved.end_time,
    resolved.location_key, resolved.activity, s.scene_description, resolved.priority,
    resolved.encounter_greeting, resolved.is_outdoor, resolved.rain_fallback_location_key,
    resolved.rain_fallback_activity, resolved.rain_fallback_greeting,
    resolved.source_type, resolved.variant_key, resolved.variant_weight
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
    c.id, (SELECT auth.uid()), NULL, pg_catalog.now(), false
  ) AS resolved
  JOIN public.character_schedules s ON s.id = resolved.schedule_id
  WHERE p_character_ids IS NOT NULL
    AND pg_catalog.cardinality(p_character_ids) BETWEEN 1 AND 10
    AND c.visibility = 'public'
    AND c.review_status = 'approved'
    AND c.rights_confirmed IS TRUE
    AND c.deleted_at IS NULL
    AND c.account_archived_at IS NULL
  ORDER BY c.id, resolved.priority DESC, resolved.start_time;
$function$;

CREATE OR REPLACE FUNCTION public.get_encounter_scene_catalog()
RETURNS TABLE(location_key text, display_name text, icon text, marker_x integer, marker_y integer, heading text, description text, event_label text, event_title text, event_description text, is_dynamic boolean, character_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    r.location_key, r.display_name, r.icon, r.marker_x, r.marker_y, r.heading,
    r.description, r.event_label, r.event_title, r.event_description,
    false AS is_dynamic,
    pg_catalog.count(DISTINCT c.id) AS character_count
  FROM public.encounter_scene_registry r
  LEFT JOIN public.character_schedules s
    ON s.location_key = r.location_key
   AND s.is_active IS TRUE
   AND s.source_type IN ('manual', 'ai')
   AND s.special_event_key IS NULL
  LEFT JOIN public.characters c
    ON c.id = s.character_id
   AND c.visibility = 'public'
   AND c.review_status = 'approved'
   AND c.rights_confirmed IS TRUE
   AND c.deleted_at IS NULL
   AND c.account_archived_at IS NULL
   AND c.is_nsfw IS FALSE
  WHERE r.is_active IS TRUE
    AND r.is_dynamic IS FALSE
    AND r.location_key IN (
      'waterfront', 'commercial', 'airport', 'university', 'park',
      'shopping-street', 'department-store', 'hospital', 'night-bar',
      'live-house', 'luxury-apartment', 'apartment', 'convenience-store',
      'private-club'
    )
  GROUP BY
    r.location_key, r.display_name, r.icon, r.marker_x, r.marker_y,
    r.heading, r.description, r.event_label, r.event_title, r.event_description
  ORDER BY r.display_order, r.location_key;
$function$;

CREATE OR REPLACE FUNCTION public.get_encounter_scene_registry()
RETURNS TABLE(location_key text, display_name text, icon text, marker_x integer, marker_y integer, heading text, description text, event_label text, event_title text, event_description text, character_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    r.location_key, r.display_name, r.icon, r.marker_x, r.marker_y, r.heading,
    r.description, r.event_label, r.event_title, r.event_description,
    pg_catalog.count(DISTINCT c.id) AS character_count
  FROM public.encounter_scene_registry r
  JOIN public.character_schedules s
    ON s.location_key = r.location_key
   AND s.is_active IS TRUE
   AND s.special_event_key IS NULL
  JOIN public.characters c ON c.id = s.character_id
  WHERE r.is_dynamic IS TRUE
    AND r.is_active IS TRUE
    AND c.visibility = 'public'
    AND c.review_status = 'approved'
    AND c.rights_confirmed IS TRUE
    AND c.deleted_at IS NULL
    AND c.account_archived_at IS NULL
    AND (
      c.is_nsfw IS NOT TRUE
      OR ((SELECT auth.uid()) IS NOT NULL AND private.current_user_is_adult())
    )
  GROUP BY
    r.location_key, r.display_name, r.icon, r.marker_x, r.marker_y,
    r.heading, r.description, r.event_label, r.event_title,
    r.event_description, r.minimum_character_count, r.display_order
  HAVING pg_catalog.count(DISTINCT c.id) >= r.minimum_character_count
  ORDER BY r.display_order, r.location_key
  LIMIT 3;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_character_leaderboard(
  p_period text DEFAULT 'all'::text,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_tags text[] DEFAULT NULL::text[],
  p_search text DEFAULT NULL::text
)
RETURNS TABLE(character_id uuid, turn_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH params AS (
    SELECT
      COALESCE(p_period, 'all') AS period,
      (pg_catalog.now() AT TIME ZONE 'Asia/Taipei')::date AS local_today,
      CASE
        WHEN p_period = 'month'
          THEN pg_catalog.date_trunc('month', pg_catalog.now() AT TIME ZONE 'Asia/Taipei')::date
        WHEN p_period = 'week'
          THEN ((pg_catalog.now() AT TIME ZONE 'Asia/Taipei')::date
            - (EXTRACT(isodow FROM (pg_catalog.now() AT TIME ZONE 'Asia/Taipei'))::integer - 1))
        ELSE (pg_catalog.now() AT TIME ZONE 'Asia/Taipei')::date
      END AS period_start
  ),
  allowed AS (
    SELECT c.id AS character_id, c.first_published_at
    FROM public.characters AS c
    CROSS JOIN params AS p
    WHERE c.visibility = 'public'
      AND c.deleted_at IS NULL
      AND c.account_archived_at IS NULL
      AND c.review_status = 'approved'
      AND c.rights_confirmed IS TRUE
      AND (
        c.is_nsfw IS NOT TRUE
        OR ((SELECT auth.uid()) IS NOT NULL AND private.current_user_is_adult())
      )
      AND (
        COALESCE(pg_catalog.cardinality(p_tags), 0) = 0
        OR c.tags @> pg_catalog.to_jsonb(p_tags)
      )
      AND (
        NULLIF(pg_catalog.btrim(p_search), '') IS NULL
        OR c.name ILIKE '%' || pg_catalog.btrim(p_search) || '%'
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.jsonb_array_elements_text(
            CASE
              WHEN pg_catalog.jsonb_typeof(c.tags) = 'array' THEN c.tags
              ELSE '[]'::jsonb
            END
          ) AS tag(value)
          WHERE tag.value ILIKE '%' || pg_catalog.btrim(p_search) || '%'
        )
      )
      AND p.period IN ('all', 'month', 'week')
  ),
  all_time AS (
    SELECT counts.character_id, counts.turn_count
    FROM public.get_character_turn_counts(
      ARRAY(SELECT a.character_id FROM allowed AS a)
    ) AS counts
    CROSS JOIN params AS p
    WHERE p.period = 'all'
  ),
  period_counts AS (
    SELECT d.character_id, pg_catalog.sum(d.turn_count)::bigint AS turn_count
    FROM public.character_turn_daily_stats AS d
    JOIN allowed AS a ON a.character_id = d.character_id
    CROSS JOIN params AS p
    WHERE p.period IN ('month', 'week')
      AND d.activity_date >= p.period_start
      AND d.activity_date <= p.local_today
    GROUP BY d.character_id
  ),
  counts AS (
    SELECT * FROM all_time
    UNION ALL
    SELECT * FROM period_counts
  )
  SELECT c.character_id, c.turn_count
  FROM counts AS c
  WHERE c.turn_count > 0
  ORDER BY c.turn_count DESC, c.character_id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
  OFFSET LEAST(GREATEST(COALESCE(p_offset, 0), 0), 10000);
$function$;
