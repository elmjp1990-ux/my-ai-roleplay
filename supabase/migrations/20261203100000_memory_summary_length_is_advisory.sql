-- Treat Story and group memory summary character ranges as prompt guidance only.
-- The AI worker validates non-empty content; storage and owner edit RPCs must
-- not reject summaries because they are shorter or longer than suggested.

BEGIN;

ALTER TABLE public.ai_model_usage
  DROP CONSTRAINT IF EXISTS ai_model_usage_summary_check;

ALTER TABLE public.chat_group_memory_summaries
  DROP CONSTRAINT IF EXISTS chat_group_memory_summaries_summary_check;

CREATE OR REPLACE FUNCTION public.update_story_memory_summary(
  p_session_id uuid,
  p_batch_number integer,
  p_summary text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_updated integer := 0;
BEGIN
  IF auth.uid() IS NULL
    OR p_session_id IS NULL
    OR p_batch_number IS NULL
    OR p_batch_number < 1
  THEN
    RETURN false;
  END IF;

  UPDATE public.ai_model_usage u
  SET summary = COALESCE(v_summary, ''),
      important = CASE WHEN v_summary IS NULL THEN false ELSE u.important END
  WHERE u.session_id = p_session_id
    AND u.user_id = (SELECT auth.uid())
    AND u.generation_type = 'memory_summary'
    AND u.batch_number = p_batch_number
    AND u.status = 'completed'
    AND u.summary IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.chat_sessions s
      WHERE s.id = u.session_id
        AND s.user_id = (SELECT auth.uid())
        AND s.chat_mode = 'story'
        AND s.deleted_at IS NULL
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.update_story_memory_summary(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_story_memory_summary(uuid, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_group_memory_summary(
  p_group_id uuid,
  p_batch_number integer,
  p_summary text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_updated integer;
BEGIN
  IF auth.uid() IS NULL OR p_group_id IS NULL OR p_batch_number IS NULL THEN
    RAISE EXCEPTION 'invalid_group_memory_summary_request' USING ERRCODE = '22023';
  END IF;

  UPDATE public.chat_group_memory_summaries s
  SET summary = v_summary,
      important = CASE WHEN v_summary IS NULL THEN false ELSE s.important END,
      user_edited = true,
      updated_at = now()
  FROM public.chat_groups g
  WHERE s.group_id = p_group_id
    AND s.batch_number = p_batch_number
    AND s.status = 'completed'
    AND g.id = s.group_id
    AND g.owner_id = (SELECT auth.uid())
    AND g.deleted_at IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.update_group_memory_summary(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_group_memory_summary(uuid, integer, text) TO authenticated;

COMMIT;
