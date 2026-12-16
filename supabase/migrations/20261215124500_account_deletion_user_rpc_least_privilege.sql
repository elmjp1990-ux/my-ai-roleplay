-- Keep player-facing account-deletion RPCs authenticated-only.
-- These functions derive the target account from auth.uid(); service_role has
-- no user identity here and does not need an alternate execution path.
-- Worker operations remain on the separate service_role-only leased RPC set.

BEGIN;

REVOKE EXECUTE ON FUNCTION public.request_account_deletion() FROM service_role;
REVOKE EXECUTE ON FUNCTION public.get_account_deletion_status() FROM service_role;

DO $$
DECLARE
  v_name text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'public.request_account_deletion()',
    'public.cancel_account_deletion()',
    'public.get_account_deletion_status()'
  ]
  LOOP
    IF has_function_privilege('anon', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'account_deletion_user_rpc_must_not_be_anon_executable: %', v_name;
    END IF;
    IF NOT has_function_privilege('authenticated', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'account_deletion_user_rpc_must_remain_authenticated_executable: %', v_name;
    END IF;
    IF has_function_privilege('service_role', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'account_deletion_user_rpc_must_not_be_service_role_executable: %', v_name;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'public.claim_account_deletion_work_items(integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_account_deletion_work_items(integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.claim_account_deletion_work_items(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'account_deletion_claim_rpc_role_boundary_invalid';
  END IF;

  IF has_function_privilege('anon', 'public.prepare_account_deletion_leased(uuid,uuid,bigint)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.prepare_account_deletion_leased(uuid,uuid,bigint)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.prepare_account_deletion_leased(uuid,uuid,bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'account_deletion_prepare_rpc_role_boundary_invalid';
  END IF;

  IF has_function_privilege('anon', 'public.finalize_account_deletion_leased(uuid,uuid,uuid,bigint)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.finalize_account_deletion_leased(uuid,uuid,uuid,bigint)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.finalize_account_deletion_leased(uuid,uuid,uuid,bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'account_deletion_finalize_rpc_role_boundary_invalid';
  END IF;
END;
$$;

COMMIT;
