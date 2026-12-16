-- The account-deletion request row is read by service-role Edge Functions,
-- but all mutations must go through authenticated owner RPCs or postgres-owned
-- SECURITY DEFINER worker RPCs. No runtime service-role client needs table DML.

BEGIN;

REVOKE ALL ON TABLE public.account_deletion_requests FROM service_role;
GRANT SELECT ON TABLE public.account_deletion_requests TO service_role;

DO $$
BEGIN
  IF NOT has_table_privilege('service_role', 'public.account_deletion_requests', 'SELECT') THEN
    RAISE EXCEPTION 'account_deletion_requests_service_role_select_required';
  END IF;

  IF has_table_privilege('service_role', 'public.account_deletion_requests', 'INSERT')
     OR has_table_privilege('service_role', 'public.account_deletion_requests', 'UPDATE')
     OR has_table_privilege('service_role', 'public.account_deletion_requests', 'DELETE')
     OR has_table_privilege('service_role', 'public.account_deletion_requests', 'TRUNCATE')
     OR has_table_privilege('service_role', 'public.account_deletion_requests', 'REFERENCES')
     OR has_table_privilege('service_role', 'public.account_deletion_requests', 'TRIGGER') THEN
    RAISE EXCEPTION 'account_deletion_requests_service_role_must_be_read_only';
  END IF;
END;
$$;

COMMIT;
