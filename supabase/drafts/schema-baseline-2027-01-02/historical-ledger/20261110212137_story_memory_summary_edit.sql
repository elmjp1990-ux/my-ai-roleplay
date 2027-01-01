-- Historical source archive: exact SQL statements from TEST ledger version 20261110212137 (story_memory_summary_edit).
-- Captured 2027-01-02 from supabase_migrations.schema_migrations.statements.
-- DO NOT APPLY FROM THIS DRAFT DIRECTORY. Preserve this body when reconstructing history.

BEGIN;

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
  v_other_chars integer := 0;
  v_updated integer := 0;
BEGIN
  IF auth.uid() IS NULL
    OR p_session_id IS NULL
    OR p_batch_number IS NULL
    OR p_batch_number < 1
    OR char_length(COALESCE(v_summary, '')) > 10000
  THEN
    RETURN false;
  END IF;

  SELECT COALESCE(SUM(char_length(u.summary)), 0)::integer
    INTO v_other_chars
  FROM public.ai_model_usage u
  WHERE u.session_id = p_session_id
    AND u.user_id = (SELECT auth.uid())
    AND u.generation_type = 'memory_summary'
    AND u.status = 'completed'
    AND u.batch_number <> p_batch_number
    AND u.summary IS NOT NULL;

  IF v_other_chars + char_length(COALESCE(v_summary, '')) > 10000 THEN
    RETURN false;
  END IF;

  UPDATE public.ai_model_usage u
  SET summary = v_summary,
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

COMMIT;
