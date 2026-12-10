-- Restrict the legacy single-character counter RPC.
-- Current frontend callers use get_character_turn_counts(uuid[]) instead.
-- Keep the function and service_role grant for trusted backend compatibility;
-- do not expose this SECURITY DEFINER aggregate endpoint to public clients.
BEGIN;

REVOKE EXECUTE ON FUNCTION public.get_public_character_turn_count(uuid)
  FROM PUBLIC, anon, authenticated;

DO $legacy_turn_count_acl$
DECLARE
  v_function oid := pg_catalog.to_regprocedure('public.get_public_character_turn_count(uuid)');
BEGIN
  IF v_function IS NULL THEN
    RAISE EXCEPTION 'legacy public character turn-count function is missing';
  END IF;

  IF pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute legacy public character turn-count RPC';
  END IF;
  IF pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must not execute legacy public character turn-count RPC';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(
      COALESCE(
        (SELECT p.proacl FROM pg_catalog.pg_proc p WHERE p.oid = v_function),
        pg_catalog.acldefault('f', (SELECT p.proowner FROM pg_catalog.pg_proc p WHERE p.oid = v_function))
      )
    ) AS acl
    WHERE acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC must not execute legacy public character turn-count RPC';
  END IF;
  IF NOT pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role compatibility grant must remain';
  END IF;
END;
$legacy_turn_count_acl$;

COMMIT;
