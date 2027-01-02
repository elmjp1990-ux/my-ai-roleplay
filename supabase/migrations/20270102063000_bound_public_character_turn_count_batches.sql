
-- Keep the public batch RPC bounded while allowing the leaderboard to aggregate
-- all eligible characters through a private, non-Data-API helper.

CREATE OR REPLACE FUNCTION private.get_character_turn_counts_internal(p_character_ids uuid[])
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

REVOKE ALL ON FUNCTION private.get_character_turn_counts_internal(uuid[])
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_character_turn_counts(p_character_ids uuid[])
RETURNS TABLE(character_id uuid, turn_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT counts.character_id, counts.turn_count
  FROM private.get_character_turn_counts_internal(
    CASE
      WHEN p_character_ids IS NOT NULL
        AND pg_catalog.cardinality(p_character_ids) BETWEEN 1 AND 100
      THEN p_character_ids
      ELSE ARRAY[]::uuid[]
    END
  ) AS counts;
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
    FROM private.get_character_turn_counts_internal(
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
