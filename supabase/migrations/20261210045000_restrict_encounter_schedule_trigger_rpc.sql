-- Trigger-only SECURITY DEFINER function; it must not be callable as a PostgREST RPC.
-- Trigger execution continues to run with the function owner's privileges after this revoke.

BEGIN;

REVOKE ALL ON FUNCTION public.on_encounter_manual_schedule_changed()
  FROM PUBLIC, anon, authenticated, service_role;

DO $verification$
DECLARE
  v_trigger_count integer;
  v_function_oid oid := 'public.on_encounter_manual_schedule_changed()'::regprocedure;
BEGIN
  SELECT count(*)
  INTO v_trigger_count
  FROM pg_catalog.pg_trigger t
  WHERE t.tgfoid = v_function_oid
    AND NOT t.tgisinternal;

  IF v_trigger_count <> 3 THEN
    RAISE EXCEPTION
      'Expected 3 character schedule triggers, found %',
      v_trigger_count;
  END IF;

  IF pg_catalog.has_function_privilege('anon', v_function_oid, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', v_function_oid, 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', v_function_oid, 'EXECUTE')
     OR EXISTS (
       SELECT 1
       FROM pg_catalog.aclexplode(
         COALESCE(
           (SELECT p.proacl FROM pg_catalog.pg_proc p WHERE p.oid = v_function_oid),
           pg_catalog.acldefault('f', (SELECT p.proowner FROM pg_catalog.pg_proc p WHERE p.oid = v_function_oid))
         )
       ) AS privilege
       WHERE privilege.grantee = 0
         AND privilege.privilege_type = 'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Trigger-only function still has an exposed EXECUTE grant';
  END IF;
END;
$verification$;

COMMIT;
