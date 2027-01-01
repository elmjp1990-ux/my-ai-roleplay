-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234312 20261227170000_guard_missing_taiwan_calendar_table
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Make Taiwan holiday lookup optional for disposable/current schemas that do not include
-- the calendar-day source table. If present, use it; if absent, fixed-date and birthday
-- events remain fully resolvable and Taiwan holidays safely return no match.
BEGIN;

CREATE OR REPLACE FUNCTION public.resolve_proactive_calendar_event(
  p_calendar_date date,
  p_player_birthday date DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_is_holiday boolean := false;
BEGIN
  IF p_calendar_date IS NULL THEN RETURN NULL; END IF;

  IF p_player_birthday IS NOT NULL
     AND extract(month FROM p_calendar_date) = extract(month FROM p_player_birthday)
     AND extract(day FROM p_calendar_date) = extract(day FROM p_player_birthday) THEN
    RETURN 'player_birthday';
  END IF;

  IF p_calendar_date = make_date(extract(year FROM p_calendar_date)::integer, 1, 1) THEN
    RETURN 'new_year';
  END IF;

  IF p_calendar_date = make_date(extract(year FROM p_calendar_date)::integer, 12, 25) THEN
    RETURN 'christmas';
  END IF;

  IF pg_catalog.to_regclass('public.taiwan_calendar_days') IS NOT NULL THEN
    EXECUTE
      'SELECT EXISTS (
         SELECT 1 FROM public.taiwan_calendar_days c
         WHERE c.calendar_date = $1
           AND c.day_type = ''holiday''
           AND NULLIF(pg_catalog.btrim(c.holiday_name), '''') IS NOT NULL
       )'
      INTO v_is_holiday
      USING p_calendar_date;
  END IF;

  IF v_is_holiday THEN
    RETURN 'taiwan_public_holiday';
  END IF;

  RETURN NULL;
END;
$function$;

COMMENT ON FUNCTION public.resolve_proactive_calendar_event(date,date) IS
  'Deterministic resolver for New Year, Christmas, Taiwan calendar holidays when the source table exists, and supplied player birthday. Missing Taiwan holiday source safely yields no match; no send/queue side effects.';

COMMIT;
