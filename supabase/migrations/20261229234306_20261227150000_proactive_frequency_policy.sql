-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234306 20261227150000_proactive_frequency_policy
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Central, service-only tuning data for affinity/personality proactive frequency.
-- Scheduler consumes the returned interval; this migration does not schedule or send.
BEGIN;

CREATE TABLE IF NOT EXISTS public.proactive_message_affection_frequency (
  band_key text PRIMARY KEY CHECK (band_key ~ '^[a-z0-9_]{2,40}$'),
  affinity_min smallint NOT NULL CHECK (affinity_min BETWEEN -100 AND 100),
  affinity_max smallint NOT NULL CHECK (affinity_max BETWEEN -100 AND 100),
  baseline_interval_hours numeric(5,2) NOT NULL CHECK (baseline_interval_hours BETWEEN 6 AND 168),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (affinity_max >= affinity_min),
  EXCLUDE USING gist (int4range(affinity_min, affinity_max, '[]') WITH &&)
);

CREATE TABLE IF NOT EXISTS public.proactive_message_personality_frequency (
  trait_key text PRIMARY KEY CHECK (trait_key ~ '^[a-z0-9_]{2,64}$'),
  interval_multiplier numeric(4,2) NOT NULL CHECK (interval_multiplier BETWEEN 0.25 AND 2.5),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.proactive_message_affection_frequency ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proactive_message_personality_frequency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.proactive_message_affection_frequency,
  public.proactive_message_personality_frequency FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.proactive_message_affection_frequency,
  public.proactive_message_personality_frequency TO service_role;

INSERT INTO public.proactive_message_affection_frequency
  (band_key,affinity_min,affinity_max,baseline_interval_hours)
VALUES
  ('affection_negative_100_to_minus_1',-100,-1,72),
  ('affection_0_19',0,19,72),
  ('affection_20_39',20,39,48),
  ('affection_40_59',40,59,36),
  ('affection_60_79',60,79,24),
  ('affection_80_99',80,99,18),
  ('affection_100_plus',100,100,12)
ON CONFLICT (band_key) DO UPDATE
SET affinity_min=EXCLUDED.affinity_min,affinity_max=EXCLUDED.affinity_max,
    baseline_interval_hours=EXCLUDED.baseline_interval_hours,updated_at=clock_timestamp();

INSERT INTO public.proactive_message_personality_frequency (trait_key,interval_multiplier)
VALUES
  ('outgoing_warm',1.50),
  ('clingy_dependent',1.80),
  ('tsundere',1.00),
  ('slow_warm_introverted',0.60),
  ('cool_independent',0.50),
  ('romantic_sentimental',1.20),
  ('neutral',1.00)
ON CONFLICT (trait_key) DO UPDATE
SET interval_multiplier=EXCLUDED.interval_multiplier,updated_at=clock_timestamp();

CREATE OR REPLACE FUNCTION public.calculate_proactive_message_min_interval(
  p_affinity integer,
  p_personality_traits text[] DEFAULT ARRAY['neutral']::text[]
)
RETURNS interval
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_affinity integer := LEAST(GREATEST(COALESCE(p_affinity,0),-100),100);
  v_baseline_hours numeric;
  v_multiplier numeric;
  v_trait_count integer;
  v_interval_hours numeric;
BEGIN
  IF COALESCE(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT f.baseline_interval_hours INTO v_baseline_hours
  FROM public.proactive_message_affection_frequency f
  WHERE f.enabled AND v_affinity BETWEEN f.affinity_min AND f.affinity_max
  ORDER BY f.affinity_min DESC LIMIT 1;
  v_baseline_hours := COALESCE(v_baseline_hours,72);

  SELECT AVG(p.interval_multiplier),COUNT(*)
  INTO v_multiplier,v_trait_count
  FROM (
    SELECT DISTINCT t.trait_key,t.interval_multiplier
    FROM unnest(COALESCE(p_personality_traits,ARRAY['neutral']::text[])) AS input_trait(trait_key)
    JOIN public.proactive_message_personality_frequency t
      ON t.trait_key=input_trait.trait_key AND t.enabled
  ) p;
  v_multiplier := LEAST(GREATEST(COALESCE(v_multiplier,1.0),0.5),1.8);
  v_interval_hours := LEAST(GREATEST(v_baseline_hours / v_multiplier,6),168);
  RETURN make_interval(secs => (v_interval_hours * 3600)::double precision);
END;
$function$;

REVOKE ALL ON FUNCTION public.calculate_proactive_message_min_interval(integer,text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_proactive_message_min_interval(integer,text[])
  TO service_role;

COMMENT ON FUNCTION public.calculate_proactive_message_min_interval(integer,text[]) IS
  'Returns bounded proactive minimum cooldown from configurable affinity bands and normalized personality traits. Does not bypass unread/read-without-reply/archive gates or send messages.';

COMMIT;
