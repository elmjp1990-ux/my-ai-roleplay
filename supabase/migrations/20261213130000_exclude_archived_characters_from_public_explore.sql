-- Keep account-archived characters out of all public discovery paths.
-- Existing sessions retain their snapshots and remain readable through session access.
BEGIN;

DROP POLICY IF EXISTS "角色讀取須符合可見性與年齡限制" ON public.characters;
CREATE POLICY "角色讀取須符合可見性與年齡限制"
ON public.characters
FOR SELECT
TO anon, authenticated
USING (
  author_id = (SELECT auth.uid())
  OR (
    visibility = 'public'
    AND deleted_at IS NULL
    AND account_archived_at IS NULL
    AND (
      is_nsfw IS NOT TRUE
      OR ((SELECT auth.uid()) IS NOT NULL AND private.current_user_is_adult())
    )
  )
);

CREATE OR REPLACE FUNCTION public.get_public_character_leaderboard(
  p_period text DEFAULT 'all',
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_tags text[] DEFAULT NULL,
  p_search text DEFAULT NULL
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

REVOKE ALL ON FUNCTION public.get_public_character_leaderboard(text, integer, integer, text[], text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_character_leaderboard(text, integer, integer, text[], text)
  TO anon, authenticated, service_role;

COMMIT;
