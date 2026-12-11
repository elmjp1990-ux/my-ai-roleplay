-- Prevent authenticated callers from probing another owner's memory-summary lengths.
-- Keep the existing boolean return contract: non-owners receive false before any summary rows are read.
BEGIN;

CREATE OR REPLACE FUNCTION public.update_story_memory_summary(
  p_session_id uuid, p_batch_number integer, p_summary text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_updated integer := 0;
  v_other_chars integer := 0;
BEGIN
  IF v_user_id IS NULL OR p_session_id IS NULL OR p_batch_number IS NULL OR p_batch_number < 1 THEN
    RETURN false;
  END IF;

  -- Check ownership before reading any summary rows or computing their aggregate length.
  IF NOT EXISTS (
    SELECT 1
    FROM public.chat_sessions s
    WHERE s.id = p_session_id
      AND s.user_id = v_user_id
      AND s.chat_mode = 'story'
      AND s.deleted_at IS NULL
  ) THEN
    RETURN false;
  END IF;

  IF v_summary IS NOT NULL AND char_length(v_summary) > 10000 THEN
    RAISE EXCEPTION 'story_memory_summary_exceeds_total_limit' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(sum(char_length(u.summary)), 0)::integer INTO v_other_chars
  FROM public.ai_model_usage u
  WHERE u.session_id = p_session_id
    AND u.user_id = v_user_id
    AND u.generation_type = 'memory_summary'
    AND u.status = 'completed'
    AND u.memory_state = 'included'
    AND u.batch_number <> p_batch_number
    AND NULLIF(btrim(u.summary), '') IS NOT NULL;

  IF v_summary IS NOT NULL AND v_other_chars + char_length(v_summary) > 10000 THEN
    RAISE EXCEPTION 'story_memory_summary_total_limit_exceeded' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ai_model_usage u
  SET summary = COALESCE(v_summary, ''),
      memory_state = CASE WHEN v_summary IS NULL THEN 'evicted' ELSE 'included' END,
      important = CASE WHEN v_summary IS NULL THEN false ELSE u.important END
  WHERE u.session_id = p_session_id
    AND u.user_id = v_user_id
    AND u.generation_type = 'memory_summary'
    AND u.batch_number = p_batch_number
    AND u.status = 'completed'
    AND u.summary IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.chat_sessions s
      WHERE s.id = u.session_id
        AND s.user_id = v_user_id
        AND s.chat_mode = 'story'
        AND s.deleted_at IS NULL
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_group_memory_summary(
  p_group_id uuid, p_batch_number integer, p_summary text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_updated integer := 0;
  v_other_chars integer := 0;
BEGIN
  IF v_user_id IS NULL OR p_group_id IS NULL OR p_batch_number IS NULL THEN
    RAISE EXCEPTION 'invalid_group_memory_summary_request' USING ERRCODE = '22023';
  END IF;

  -- Check ownership before reading any summary rows or computing their aggregate length.
  IF NOT EXISTS (
    SELECT 1
    FROM public.chat_groups g
    WHERE g.id = p_group_id
      AND g.owner_id = v_user_id
      AND g.deleted_at IS NULL
  ) THEN
    RETURN false;
  END IF;

  IF v_summary IS NOT NULL THEN
    SELECT COALESCE(sum(char_length(s.summary)), 0)::integer INTO v_other_chars
    FROM public.chat_group_memory_summaries s
    JOIN public.chat_groups g
      ON g.id = s.group_id
     AND g.owner_id = v_user_id
     AND g.deleted_at IS NULL
    WHERE s.group_id = p_group_id
      AND s.status = 'completed'
      AND s.memory_state = 'included'
      AND s.batch_number <> p_batch_number
      AND NULLIF(btrim(s.summary), '') IS NOT NULL;

    IF char_length(v_summary) > 10000 OR v_other_chars + char_length(v_summary) > 10000 THEN
      RAISE EXCEPTION 'group_memory_summary_total_limit_exceeded' USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.chat_group_memory_summaries s
  SET summary = v_summary,
      memory_state = CASE WHEN v_summary IS NULL THEN 'evicted' ELSE 'included' END,
      important = CASE WHEN v_summary IS NULL THEN false ELSE s.important END,
      user_edited = true,
      updated_at = now()
  FROM public.chat_groups g
  WHERE s.group_id = p_group_id
    AND s.batch_number = p_batch_number
    AND s.status = 'completed'
    AND g.id = s.group_id
    AND g.owner_id = v_user_id
    AND g.deleted_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

COMMIT;
