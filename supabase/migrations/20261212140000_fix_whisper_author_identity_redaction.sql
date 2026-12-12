-- Redacted whisper threads must not disclose the author or reply-parent UUIDs.
-- The API returns a generic placeholder only; identity lookup is withheld for every
-- row in a whisper ancestry, including replies and deleted whisper comments.

CREATE OR REPLACE FUNCTION public.get_character_comments_safe(p_character_id uuid)
RETURNS TABLE(
  id uuid,
  character_id uuid,
  author_id uuid,
  content text,
  parent_id uuid,
  is_whisper boolean,
  is_deleted boolean,
  created_at timestamptz,
  updated_at timestamptz,
  is_redacted boolean
)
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
      cm.id,
      cm.character_id,
      cm.author_id,
      cm.content,
      cm.parent_id,
      cm.is_whisper,
      cm.is_deleted,
      cm.created_at,
      cm.updated_at,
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

REVOKE ALL ON FUNCTION public.get_character_comments_safe(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_character_comments_safe(uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_character_comments_safe_page(
  p_character_id uuid,
  p_limit integer DEFAULT 10,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  id uuid,
  character_id uuid,
  author_id uuid,
  content text,
  parent_id uuid,
  is_whisper boolean,
  is_deleted boolean,
  created_at timestamptz,
  updated_at timestamptz,
  is_redacted boolean
)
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
      cm.id,
      cm.character_id,
      cm.author_id,
      cm.content,
      cm.parent_id,
      cm.is_whisper,
      cm.is_deleted,
      cm.created_at,
      cm.updated_at,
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

REVOKE ALL ON FUNCTION public.get_character_comments_safe_page(uuid, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_character_comments_safe_page(uuid, integer, integer) TO anon, authenticated, service_role;
