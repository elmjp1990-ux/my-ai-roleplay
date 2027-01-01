-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234257 20261227120000_proactive_calendar_event_templates
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Low-cost real-world calendar and player-birthday event template catalog.
-- Event detection is deterministic; messages come from curated templates, not an LLM.
-- This migration does not schedule or send messages and does not guess the player's birthday column.
BEGIN;

CREATE TABLE IF NOT EXISTS public.proactive_message_event_catalog (
  event_key text PRIMARY KEY CHECK (event_key ~ '^[a-z0-9_]{2,64}$'),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 80),
  recurrence text NOT NULL CHECK (recurrence IN ('annual_fixed','taiwan_calendar','player_birthday')),
  month_number smallint,
  day_number smallint,
  is_enabled boolean NOT NULL DEFAULT true,
  selection_policy text NOT NULL DEFAULT 'random_without_recent_repeats'
    CHECK (selection_policy IN ('random_without_recent_repeats','affection_weighted','persona_weighted')),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CHECK (
    (recurrence = 'annual_fixed' AND month_number BETWEEN 1 AND 12 AND day_number BETWEEN 1 AND 31)
    OR (recurrence IN ('taiwan_calendar','player_birthday') AND month_number IS NULL AND day_number IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.proactive_message_event_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL REFERENCES public.proactive_message_event_catalog(event_key) ON DELETE CASCADE,
  template_key text NOT NULL CHECK (template_key ~ '^[a-z0-9_]{2,100}$'),
  message_text text NOT NULL CHECK (char_length(message_text) BETWEEN 1 AND 1200),
  tone_tags text[] NOT NULL DEFAULT '{}',
  affection_min smallint NOT NULL DEFAULT -100 CHECK (affection_min BETWEEN -100 AND 100),
  affection_max smallint NOT NULL DEFAULT 100 CHECK (affection_max BETWEEN -100 AND 100),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  UNIQUE (event_key, template_key),
  CHECK (affection_max >= affection_min)
);

CREATE INDEX IF NOT EXISTS proactive_event_templates_selection_idx
  ON public.proactive_message_event_templates (event_key, active, affection_min, affection_max);

ALTER TABLE public.proactive_message_event_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proactive_message_event_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.proactive_message_event_catalog, public.proactive_message_event_templates
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.proactive_message_event_catalog,
  public.proactive_message_event_templates TO service_role;

INSERT INTO public.proactive_message_event_catalog
  (event_key, display_name, recurrence, month_number, day_number)
VALUES
  ('new_year', '新年', 'annual_fixed', 1, 1),
  ('christmas', '聖誕節', 'annual_fixed', 12, 25),
  ('taiwan_public_holiday', '台灣重要節日', 'taiwan_calendar', NULL, NULL),
  ('player_birthday', '玩家生日', 'player_birthday', NULL, NULL)
ON CONFLICT (event_key) DO UPDATE
SET display_name = EXCLUDED.display_name,
    recurrence = EXCLUDED.recurrence,
    month_number = EXCLUDED.month_number,
    day_number = EXCLUDED.day_number,
    updated_at = pg_catalog.now();

-- Worker supplies a birthday date only after reading the canonical profile field.
-- This function deliberately has no profile-table dependency until that field is audited.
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

  IF EXISTS (
    SELECT 1 FROM public.taiwan_calendar_days c
    WHERE c.calendar_date = p_calendar_date
      AND c.day_type = 'holiday'
      AND NULLIF(pg_catalog.btrim(c.holiday_name), '') IS NOT NULL
  ) THEN
    RETURN 'taiwan_public_holiday';
  END IF;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_proactive_calendar_event(date,date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_proactive_calendar_event(date,date) TO service_role;

COMMENT ON TABLE public.proactive_message_event_templates IS
  'Curated deterministic event message pool. Target design is about 100 varied templates per event; template sends make no LLM/provider call.';
COMMENT ON FUNCTION public.resolve_proactive_calendar_event(date,date) IS
  'Deterministic resolver for New Year, Christmas, Taiwan calendar holidays and supplied player birthday. No send/queue side effects.';

COMMIT;
