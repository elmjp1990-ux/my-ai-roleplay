-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234303 20261227140000_resolve_proactive_birthday_from_profile
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Resolve proactive calendar events against the canonical player profile birthdate.
-- Read only month/day for matching; return an event key, never the private date.
BEGIN;

CREATE OR REPLACE FUNCTION public.resolve_proactive_calendar_event_for_user(
  p_user_id uuid,
  p_calendar_date date
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_birthdate date;
BEGIN
  IF COALESCE(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_calendar_date IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT p.birthdate INTO v_birthdate
  FROM public.profiles p
  WHERE p.id = p_user_id;

  -- Optional profile birthday: missing profile/date simply means no birthday event.
  RETURN public.resolve_proactive_calendar_event(p_calendar_date,v_birthdate);
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_proactive_calendar_event_for_user(uuid,date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_proactive_calendar_event_for_user(uuid,date)
  TO service_role;

COMMENT ON FUNCTION public.resolve_proactive_calendar_event_for_user(uuid,date) IS
  'Uses the canonical profiles.birthdate field to return only a matching proactive event key. Birthday date is never returned to the worker or character context.';

COMMIT;
