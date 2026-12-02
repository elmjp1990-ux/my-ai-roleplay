-- Keep generated summaries pending when curated memories occupy the full budget.
-- A later owner edit/delete or importance change automatically drains the queue.
BEGIN;

ALTER TABLE public.ai_model_usage
  ADD COLUMN IF NOT EXISTS memory_state text NOT NULL DEFAULT 'included'
  CHECK (memory_state IN ('included', 'pending', 'evicted'));

ALTER TABLE public.chat_group_memory_summaries
  ADD COLUMN IF NOT EXISTS memory_state text NOT NULL DEFAULT 'included'
  CHECK (memory_state IN ('included', 'pending', 'evicted'));

CREATE INDEX IF NOT EXISTS ai_model_usage_memory_queue_idx
  ON public.ai_model_usage (session_id, batch_number)
  WHERE generation_type = 'memory_summary' AND status = 'completed' AND memory_state = 'pending';

CREATE INDEX IF NOT EXISTS chat_group_memory_queue_idx
  ON public.chat_group_memory_summaries (group_id, batch_number)
  WHERE status = 'completed' AND memory_state = 'pending';

CREATE OR REPLACE FUNCTION public.apply_story_memory_capacity(p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_item record;
  v_total integer;
  v_needed integer;
  v_oldest record;
BEGIN
  IF NOT public.is_service_role_request() AND NOT EXISTS (
    SELECT 1 FROM public.chat_sessions s
    WHERE s.id = p_session_id AND s.user_id = (SELECT auth.uid())
      AND s.chat_mode = 'story' AND s.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'story_memory_owner_required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('story-memory:' || p_session_id::text, 0));

  SELECT COALESCE(sum(char_length(summary)), 0)::integer INTO v_total
  FROM public.ai_model_usage
  WHERE session_id = p_session_id AND generation_type = 'memory_summary'
    AND status = 'completed' AND memory_state = 'included'
    AND NULLIF(btrim(summary), '') IS NOT NULL;

  FOR v_item IN
    SELECT id, summary, important
    FROM public.ai_model_usage
    WHERE session_id = p_session_id AND generation_type = 'memory_summary'
      AND status = 'completed' AND memory_state = 'pending'
      AND NULLIF(btrim(summary), '') IS NOT NULL
    ORDER BY batch_number ASC, created_at ASC, id ASC
  LOOP
    v_needed := char_length(v_item.summary);
    WHILE v_total + v_needed > 10000 LOOP
      SELECT id, char_length(summary) AS chars INTO v_oldest
      FROM public.ai_model_usage
      WHERE session_id = p_session_id AND generation_type = 'memory_summary'
        AND status = 'completed' AND memory_state = 'included'
        AND important = false AND id <> v_item.id
        AND NULLIF(btrim(summary), '') IS NOT NULL
      ORDER BY batch_number ASC, created_at ASC, id ASC
      LIMIT 1 FOR UPDATE;
      EXIT WHEN NOT FOUND;
      UPDATE public.ai_model_usage
      SET memory_state = 'evicted', summary = NULL
      WHERE id = v_oldest.id;
      v_total := GREATEST(0, v_total - v_oldest.chars);
    END LOOP;

    IF v_total + v_needed <= 10000 THEN
      UPDATE public.ai_model_usage SET memory_state = 'included'
      WHERE id = v_item.id AND memory_state = 'pending';
      v_total := v_total + v_needed;
    ELSE
      -- FIFO: keep this and all later summaries pending until the owner frees space.
      EXIT;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_group_memory_capacity(p_group_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_item record;
  v_total integer;
  v_needed integer;
  v_oldest record;
BEGIN
  IF NOT public.is_service_role_request() AND NOT EXISTS (
    SELECT 1 FROM public.chat_groups g
    WHERE g.id = p_group_id AND g.owner_id = (SELECT auth.uid()) AND g.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'group_memory_owner_required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('group-memory:' || p_group_id::text, 0));

  SELECT COALESCE(sum(char_length(summary)), 0)::integer INTO v_total
  FROM public.chat_group_memory_summaries
  WHERE group_id = p_group_id AND status = 'completed' AND memory_state = 'included'
    AND NULLIF(btrim(summary), '') IS NOT NULL;

  FOR v_item IN
    SELECT id, summary
    FROM public.chat_group_memory_summaries
    WHERE group_id = p_group_id AND status = 'completed' AND memory_state = 'pending'
      AND NULLIF(btrim(summary), '') IS NOT NULL
    ORDER BY batch_number ASC, created_at ASC, id ASC
  LOOP
    v_needed := char_length(v_item.summary);
    WHILE v_total + v_needed > 10000 LOOP
      SELECT id, char_length(summary) AS chars INTO v_oldest
      FROM public.chat_group_memory_summaries
      WHERE group_id = p_group_id AND status = 'completed' AND memory_state = 'included'
        AND important = false AND id <> v_item.id
        AND NULLIF(btrim(summary), '') IS NOT NULL
      ORDER BY batch_number ASC, created_at ASC, id ASC
      LIMIT 1 FOR UPDATE;
      EXIT WHEN NOT FOUND;
      UPDATE public.chat_group_memory_summaries
      SET memory_state = 'evicted', summary = NULL
      WHERE id = v_oldest.id;
      v_total := GREATEST(0, v_total - v_oldest.chars);
    END LOOP;

    IF v_total + v_needed <= 10000 THEN
      UPDATE public.chat_group_memory_summaries SET memory_state = 'included'
      WHERE id = v_item.id AND memory_state = 'pending';
      v_total := v_total + v_needed;
    ELSE
      EXIT;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_story_memory_capacity(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_group_memory_capacity(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_story_memory_capacity(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_group_memory_capacity(uuid) TO service_role;

-- Preserve the 10,000-character hard cap for owner edits, while making the
-- generated-summary queue independent from the AI usage/cost ledger.
CREATE OR REPLACE FUNCTION public.update_story_memory_summary(
  p_session_id uuid, p_batch_number integer, p_summary text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_updated integer := 0;
  v_other_chars integer := 0;
BEGIN
  IF auth.uid() IS NULL OR p_session_id IS NULL OR p_batch_number IS NULL OR p_batch_number < 1 THEN
    RETURN false;
  END IF;
  IF v_summary IS NOT NULL AND char_length(v_summary) > 10000 THEN
    RAISE EXCEPTION 'story_memory_summary_exceeds_total_limit' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(sum(char_length(u.summary)), 0)::integer INTO v_other_chars
  FROM public.ai_model_usage u
  WHERE u.session_id = p_session_id AND u.generation_type = 'memory_summary'
    AND u.status = 'completed' AND u.memory_state = 'included'
    AND u.batch_number <> p_batch_number AND NULLIF(btrim(u.summary), '') IS NOT NULL;
  IF v_summary IS NOT NULL AND v_other_chars + char_length(v_summary) > 10000 THEN
    RAISE EXCEPTION 'story_memory_summary_total_limit_exceeded' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ai_model_usage u
  SET summary = COALESCE(v_summary, ''),
      memory_state = CASE WHEN v_summary IS NULL THEN 'evicted' ELSE 'included' END,
      important = CASE WHEN v_summary IS NULL THEN false ELSE u.important END
  WHERE u.session_id = p_session_id AND u.user_id = (SELECT auth.uid())
    AND u.generation_type = 'memory_summary' AND u.batch_number = p_batch_number
    AND u.status = 'completed' AND u.summary IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.chat_sessions s WHERE s.id = u.session_id
      AND s.user_id = (SELECT auth.uid()) AND s.chat_mode = 'story' AND s.deleted_at IS NULL);
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 1 THEN
    PERFORM public.apply_story_memory_capacity(p_session_id);
  END IF;
  RETURN v_updated = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_story_memory_summary_important(
  p_session_id uuid, p_batch_number integer, p_important boolean
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_updated integer := 0;
BEGIN
  IF auth.uid() IS NULL OR p_session_id IS NULL OR p_batch_number IS NULL OR p_important IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.ai_model_usage u
  SET important = p_important
  WHERE u.session_id = p_session_id AND u.user_id = (SELECT auth.uid())
    AND u.generation_type = 'memory_summary' AND u.batch_number = p_batch_number
    AND u.status = 'completed' AND u.memory_state = 'included'
    AND EXISTS (SELECT 1 FROM public.chat_sessions s WHERE s.id = u.session_id
      AND s.user_id = (SELECT auth.uid()) AND s.chat_mode = 'story' AND s.deleted_at IS NULL);
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 1 THEN PERFORM public.apply_story_memory_capacity(p_session_id); END IF;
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
  v_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_updated integer;
  v_other_chars integer := 0;
BEGIN
  IF auth.uid() IS NULL OR p_group_id IS NULL OR p_batch_number IS NULL THEN
    RAISE EXCEPTION 'invalid_group_memory_summary_request' USING ERRCODE = '22023';
  END IF;
  IF v_summary IS NOT NULL THEN
    SELECT COALESCE(sum(char_length(s.summary)), 0)::integer INTO v_other_chars
    FROM public.chat_group_memory_summaries s
    WHERE s.group_id = p_group_id AND s.status = 'completed'
      AND s.memory_state = 'included' AND s.batch_number <> p_batch_number
      AND NULLIF(btrim(s.summary), '') IS NOT NULL;
    IF char_length(v_summary) > 10000 OR v_other_chars + char_length(v_summary) > 10000 THEN
      RAISE EXCEPTION 'group_memory_summary_total_limit_exceeded' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.chat_group_memory_summaries s
  SET summary = v_summary,
      memory_state = CASE WHEN v_summary IS NULL THEN 'evicted' ELSE 'included' END,
      important = CASE WHEN v_summary IS NULL THEN false ELSE s.important END,
      user_edited = true, updated_at = now()
  FROM public.chat_groups g
  WHERE s.group_id = p_group_id AND s.batch_number = p_batch_number
    AND s.status = 'completed' AND g.id = s.group_id
    AND g.owner_id = (SELECT auth.uid()) AND g.deleted_at IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 1 THEN PERFORM public.apply_group_memory_capacity(p_group_id); END IF;
  RETURN v_updated = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_group_memory_summary_important(
  p_group_id uuid, p_batch_number integer, p_important boolean
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $
DECLARE v_updated integer;
BEGIN
  IF auth.uid() IS NULL OR p_group_id IS NULL OR p_batch_number IS NULL OR p_important IS NULL THEN
    RAISE EXCEPTION 'invalid_group_memory_summary_request' USING ERRCODE = '22023';
  END IF;
  UPDATE public.chat_group_memory_summaries s
  SET important = p_important, updated_at = now()
  FROM public.chat_groups g
  WHERE s.group_id = p_group_id AND s.batch_number = p_batch_number
    AND s.status = 'completed' AND s.memory_state = 'included'
    AND s.summary IS NOT NULL AND g.id = s.group_id
    AND g.owner_id = (SELECT auth.uid()) AND g.deleted_at IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 1 THEN PERFORM public.apply_group_memory_capacity(p_group_id); END IF;
  RETURN v_updated = 1;
END;
$;

REVOKE ALL ON FUNCTION public.set_story_memory_summary_important(uuid, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_story_memory_summary_important(uuid, integer, boolean) TO authenticated;

COMMIT;
