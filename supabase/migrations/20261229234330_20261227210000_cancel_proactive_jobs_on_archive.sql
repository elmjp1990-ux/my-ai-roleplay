-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234330 20261227210000_cancel_proactive_jobs_on_archive
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Cancel pending proactive work as soon as a Story session is archived, hidden,
-- deleted, or moved out of the active Story lifecycle.
BEGIN;

CREATE OR REPLACE FUNCTION public.cancel_proactive_message_jobs_for_inactive_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.deleted_at IS NOT NULL
     OR NEW.status IS DISTINCT FROM 'active'
     OR NEW.chat_mode IS DISTINCT FROM 'story'
     OR COALESCE(NEW.session_data->>'archived','false')='true'
     OR NULLIF(NEW.session_data->>'archivedAt','') IS NOT NULL
     OR COALESCE(NEW.session_data->>'hidden','false')='true' THEN
    UPDATE public.proactive_message_jobs
    SET status='cancelled',
        cancelled_at=clock_timestamp(),
        updated_at=clock_timestamp(),
        error_code='session_inactive_or_archived'
    WHERE session_id=NEW.id
      AND status IN ('queued','claimed','generated','failed');
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_proactive_message_jobs_for_inactive_session()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS cancel_proactive_message_jobs_for_inactive_session
  ON public.chat_sessions;
CREATE TRIGGER cancel_proactive_message_jobs_for_inactive_session
  AFTER UPDATE OF deleted_at,status,chat_mode,session_data
  ON public.chat_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.cancel_proactive_message_jobs_for_inactive_session();

COMMENT ON FUNCTION public.cancel_proactive_message_jobs_for_inactive_session() IS
  'Lifecycle trigger cancels queued, claimed, generated, and failed proactive jobs when a Story session is archived, hidden, deleted, or inactive.';

COMMIT;
