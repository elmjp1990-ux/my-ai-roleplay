-- LOCAL-ONLY E2E FIXTURE.
-- This trigger exists only in the disposable CI Supabase database. It lets the
-- synthetic worker test exercise an already-due request without granting the
-- service_role direct UPDATE access to account_deletion_requests in production.
-- Only the dedicated synthetic E2E email namespace is accelerated.

CREATE OR REPLACE FUNCTION public.test_only_accelerate_account_deletion_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text;
  v_now timestamptz := pg_catalog.statement_timestamp();
BEGIN
  SELECT u.email INTO v_email
  FROM auth.users AS u
  WHERE u.id = NEW.user_id;

  IF v_email LIKE 'account-deletion-worker-%@poyozz.invalid' THEN
    NEW.requested_at := v_now - interval '31 days';
    NEW.scheduled_for := v_now - interval '1 minute';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.test_only_accelerate_account_deletion_request()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS test_only_accelerate_account_deletion_request
  ON public.account_deletion_requests;

CREATE TRIGGER test_only_accelerate_account_deletion_request
BEFORE INSERT ON public.account_deletion_requests
FOR EACH ROW
EXECUTE FUNCTION public.test_only_accelerate_account_deletion_request();
