-- Retain raw AI-generation content for at most 30 days after account deletion.
-- Keep only non-content operational metadata after the deadline. This migration
-- does not create or enable a Cron; the gated account-deletion worker drains it.
CREATE OR REPLACE FUNCTION private.set_account_deletion_ai_archive_retention()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_scheduled_for timestamptz;
  v_created_at timestamptz;
BEGIN
  IF NEW.source_table <> 'ai_generation_records' THEN
    RETURN NEW;
  END IF;

  SELECT b.scheduled_for, b.created_at
    INTO v_scheduled_for, v_created_at
  FROM public.account_deletion_archive_batches AS b
  WHERE b.id = NEW.batch_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'account_deletion_archive_batch_missing';
  END IF;

  NEW.retention_until := COALESCE(
    NEW.retention_until,
    COALESCE(v_scheduled_for, v_created_at) + interval '30 days'
  );
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.set_account_deletion_ai_archive_retention()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS account_deletion_ai_archive_retention
  ON public.account_deletion_archive_items;
CREATE TRIGGER account_deletion_ai_archive_retention
BEFORE INSERT ON public.account_deletion_archive_items
FOR EACH ROW
EXECUTE FUNCTION private.set_account_deletion_ai_archive_retention();

-- Backfill already archived AI records. Other archive categories keep their
-- existing retention behavior and are deliberately untouched.
UPDATE public.account_deletion_archive_items AS i
SET retention_until = COALESCE(b.scheduled_for, b.created_at) + interval '30 days'
FROM public.account_deletion_archive_batches AS b
WHERE i.batch_id = b.id
  AND i.source_table = 'ai_generation_records'
  AND i.retention_until IS NULL;

COMMENT ON COLUMN public.account_deletion_archive_items.retention_until IS
  'For ai_generation_records, deadline to redact original content and account/chat linkage; other archive categories retain their separately reviewed policy.';

CREATE OR REPLACE FUNCTION public.purge_expired_account_deletion_ai_generation_content(
  p_limit integer DEFAULT 500
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_purged integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'invalid_ai_archive_purge_limit' USING ERRCODE = '22023';
  END IF;

  WITH candidates AS (
    SELECT i.id
    FROM public.account_deletion_archive_items AS i
    WHERE i.source_table = 'ai_generation_records'
      AND i.retention_until IS NOT NULL
      AND i.retention_until <= pg_catalog.clock_timestamp()
      AND (
        i.payload ? 'original_content'
        OR i.payload ? 'user_id'
        OR i.payload ? 'session_id'
        OR i.payload ? 'user_message_id'
        OR i.payload ? 'assistant_message_id'
      )
    ORDER BY i.retention_until, i.id
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.account_deletion_archive_items AS i
  SET payload = i.payload - ARRAY[
        'original_content',
        'user_id',
        'session_id',
        'user_message_id',
        'assistant_message_id'
      ]::text[]
  FROM candidates AS c
  WHERE i.id = c.id;

  GET DIAGNOSTICS v_purged = ROW_COUNT;
  RETURN v_purged;
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_expired_account_deletion_ai_generation_content(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_account_deletion_ai_generation_content(integer)
  TO service_role;

COMMENT ON FUNCTION public.purge_expired_account_deletion_ai_generation_content(integer) IS
  'Idempotently redacts raw AI content and account/chat linkage from account-deletion archives after 30 days; preserves minimal technical metadata and archive identity.';
