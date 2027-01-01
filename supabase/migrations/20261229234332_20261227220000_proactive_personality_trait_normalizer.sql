-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234332 20261227220000_proactive_personality_trait_normalizer
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Normalize the private character personality profile into bounded frequency-policy keys.
-- Only explicit, recognizable descriptors are mapped; unknown text falls back to neutral.
BEGIN;

CREATE OR REPLACE FUNCTION public.proactive_personality_trait_keys(
  p_personality_profile jsonb
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $function$
DECLARE
  v_text text := lower(concat_ws(' ',
    COALESCE(p_personality_profile->>'coreTraits',''),
    COALESCE(p_personality_profile->>'values',''),
    COALESCE(p_personality_profile->>'speechStyle',''),
    COALESCE(p_personality_profile->>'behaviorRules',''),
    COALESCE(p_personality_profile->>'relationshipPacing','')
  ));
  v_traits text[] := ARRAY[]::text[];
BEGIN
  IF v_text ~ '(outgoing|extrovert|warm|enthusiastic|活潑|外向|熱情|開朗|健談)' THEN
    v_traits := array_append(v_traits,'outgoing_warm');
  END IF;
  IF v_text ~ '(clingy|dependent|attached|neediness|黏人|依賴|愛撒嬌|缺乏安全感)' THEN
    v_traits := array_append(v_traits,'clingy_dependent');
  END IF;
  IF v_text ~ '(tsundere|傲嬌)' THEN
    v_traits := array_append(v_traits,'tsundere');
  END IF;
  IF v_text ~ '(introvert|shy|slow.to.warm|reserved|慢熱|內向|害羞|怕生)' THEN
    v_traits := array_append(v_traits,'slow_warm_introverted');
  END IF;
  IF v_text ~ '(cool|independent|aloof|冷淡|獨立|高冷|寡言)' THEN
    v_traits := array_append(v_traits,'cool_independent');
  END IF;
  IF v_text ~ '(romantic|sentimental|affectionate|浪漫|感性|多愁善感|深情)' THEN
    v_traits := array_append(v_traits,'romantic_sentimental');
  END IF;
  IF cardinality(v_traits)=0 THEN
    RETURN ARRAY['neutral']::text[];
  END IF;
  RETURN v_traits;
END;
$function$;

REVOKE ALL ON FUNCTION public.proactive_personality_trait_keys(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.proactive_personality_trait_keys(jsonb) IS
  'Maps explicit private character personality descriptors to bounded proactive frequency policy keys; unknown profiles use neutral.';

COMMIT;
