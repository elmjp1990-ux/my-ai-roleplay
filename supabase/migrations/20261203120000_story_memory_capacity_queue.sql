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
    IF v_needed > 10000 THEN EXIT; END IF;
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
    IF v_needed > 10000 THEN EXIT; END IF;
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



CREATE OR REPLACE FUNCTION public.get_story_memory_summaries(p_session_id uuid)
RETURNS TABLE (batch_number integer, summary text, important boolean, memory_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $
  SELECT u.batch_number, u.summary, u.important,
    COALESCE(u.processed_at, u.created_at) AS memory_at
  FROM public.ai_model_usage u
  JOIN public.chat_sessions s ON s.id = u.session_id
  WHERE u.session_id = p_session_id AND u.user_id = (SELECT auth.uid())
    AND s.user_id = (SELECT auth.uid()) AND s.chat_mode = 'story'
    AND s.deleted_at IS NULL AND u.generation_type = 'memory_summary'
    AND u.status = 'completed' AND u.memory_state = 'included'
    AND u.summary IS NOT NULL AND btrim(u.summary) <> ''
  ORDER BY u.batch_number ASC;
$;
REVOKE ALL ON FUNCTION public.get_story_memory_summaries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_story_memory_summaries(uuid) TO authenticated;

-- Expose only included summaries to Story memory consumers. Pending rows remain
-- stored in the usage ledger but are not injected into the character context.
CREATE OR REPLACE FUNCTION public.get_story_memory_summary(p_session_id uuid)
RETURNS TABLE (
  summary text,
  generation_status text,
  batch_number integer,
  settled_turn_count integer,
  updated_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $
  WITH owned AS (
    SELECT s.id, s.user_id
    FROM public.chat_sessions s
    WHERE s.id = p_session_id AND s.user_id = (SELECT auth.uid())
      AND s.chat_mode = 'story' AND s.deleted_at IS NULL
  ), counts AS (
    SELECT count(*)::integer AS settled_count
    FROM public.chat_turn_charges c
    JOIN owned o ON o.id = c.session_id AND o.user_id = c.user_id
    WHERE c.status = 'settled'
  ), latest_attempt AS (
    SELECT u.status, u.memory_state, u.batch_number, u.processed_at, u.created_at
    FROM public.ai_model_usage u JOIN owned o ON o.id = u.session_id AND o.user_id = u.user_id
    WHERE u.generation_type = 'memory_summary'
    ORDER BY u.batch_number DESC LIMIT 1
  ), latest_completed AS (
    SELECT u.summary, u.batch_number, u.processed_at
    FROM public.ai_model_usage u JOIN owned o ON o.id = u.session_id AND o.user_id = u.user_id
    WHERE u.generation_type = 'memory_summary' AND u.status = 'completed'
      AND u.memory_state = 'included' AND NULLIF(btrim(u.summary), '') IS NOT NULL
    ORDER BY u.batch_number DESC LIMIT 1
  )
  SELECT
    (SELECT l.summary FROM latest_completed l),
    COALESCE((SELECT CASE WHEN l.status = 'completed' AND l.memory_state = 'pending'
      THEN 'pending_capacity' ELSE l.status END FROM latest_attempt l),
      CASE WHEN c.settled_count >= 5 THEN 'pending' ELSE 'collecting' END),
    COALESCE((SELECT l.batch_number FROM latest_attempt l), (SELECT l.batch_number FROM latest_completed l)),
    c.settled_count,
    COALESCE((SELECT l.processed_at FROM latest_attempt l), (SELECT l.created_at FROM latest_attempt l), (SELECT l.processed_at FROM latest_completed l))
  FROM counts c WHERE EXISTS (SELECT 1 FROM owned);
$;
REVOKE ALL ON FUNCTION public.get_story_memory_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_story_memory_summary(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_group_memory_summaries(p_group_id uuid)
RETURNS TABLE (
  batch_number integer, summary text, important boolean, user_edited boolean,
  memory_at timestamptz, generation_status text, completed_turn_count integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
  WITH owned AS (
    SELECT g.id FROM public.chat_groups g
    WHERE g.id = p_group_id AND g.owner_id = (SELECT auth.uid()) AND g.deleted_at IS NULL
  ), counts AS (
    SELECT count(*)::integer AS completed_count
    FROM public.chat_group_turns t JOIN owned o ON o.id = t.group_id
    WHERE t.status = 'completed'
  ), latest AS (
    SELECT s.status, s.memory_state
    FROM public.chat_group_memory_summaries s JOIN owned o ON o.id = s.group_id
    ORDER BY s.batch_number DESC LIMIT 1
  ), completed AS (
    SELECT s.batch_number, s.summary, s.important, s.user_edited,
      COALESCE(s.processed_at, s.created_at) AS memory_at
    FROM public.chat_group_memory_summaries s JOIN owned o ON o.id = s.group_id
    WHERE s.status = 'completed' AND s.memory_state = 'included'
      AND s.summary IS NOT NULL AND btrim(s.summary) <> ''
  )
  SELECT c.batch_number, c.summary, c.important, c.user_edited, c.memory_at,
    COALESCE((SELECT CASE WHEN l.status = 'completed' AND l.memory_state = 'pending'
      THEN 'pending_capacity' ELSE l.status END FROM latest l),
      CASE WHEN n.completed_count >= 5 THEN 'pending' ELSE 'collecting' END),
    n.completed_count
  FROM completed c CROSS JOIN counts n
  UNION ALL
  SELECT NULL::integer, NULL::text, false, false, NULL::timestamptz,
    COALESCE((SELECT CASE WHEN l.status = 'completed' AND l.memory_state = 'pending'
      THEN 'pending_capacity' ELSE l.status END FROM latest l),
      CASE WHEN n.completed_count >= 5 THEN 'pending' ELSE 'collecting' END),
    n.completed_count
  FROM owned CROSS JOIN counts n
  WHERE NOT EXISTS (SELECT 1 FROM completed)
  ORDER BY batch_number NULLS LAST;
$function$;
REVOKE ALL ON FUNCTION public.get_group_memory_summaries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_memory_summaries(uuid) TO authenticated;

COMMIT;
