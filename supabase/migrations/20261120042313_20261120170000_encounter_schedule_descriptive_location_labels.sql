-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261120042313 20261120170000_encounter_schedule_descriptive_location_labels
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Permit descriptive venue labels up to 8 non-whitespace characters.
-- The TEST database may already contain this exact definition from an earlier manual application.
DO $$
DECLARE
  v_function_definition text;
  v_old_expression text := 'pg_catalog.char_length(pg_catalog.regexp_replace(pg_catalog.btrim(COALESCE(v_slot->>''location_description'', '''')), ''[[:space:]]'', '''', ''g'')) NOT BETWEEN 1 AND 4';
  v_new_expression text := 'pg_catalog.char_length(pg_catalog.regexp_replace(pg_catalog.btrim(COALESCE(v_slot->>''location_description'', '''')), ''[[:space:]]'', '''', ''g'')) NOT BETWEEN 1 AND 8';
BEGIN
  v_function_definition := pg_catalog.pg_get_functiondef('public.publish_encounter_schedule_batch(uuid,uuid,jsonb)'::regprocedure);
  IF pg_catalog.strpos(v_function_definition, v_new_expression) > 0 THEN
    NULL;
  ELSIF pg_catalog.strpos(v_function_definition, v_old_expression) > 0 THEN
    v_function_definition := pg_catalog.replace(v_function_definition, v_old_expression, v_new_expression);
    EXECUTE v_function_definition;
  ELSE
    RAISE EXCEPTION 'expected schedule location label validation expression not found';
  END IF;
END;
$$;
