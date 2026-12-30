-- One authoritative, fail-closed Vault switch shared by the scheduler and Edge Worker.
BEGIN;

CREATE OR REPLACE FUNCTION public.is_proactive_message_send_enabled()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $function$
  SELECT lower(COALESCE((
    SELECT decrypted_secret
    FROM vault.decrypted_secrets
    WHERE name = 'poyozz_proactive_send_enabled'
    LIMIT 1
  ), '')) = 'true';
$function$;

REVOKE ALL ON FUNCTION public.is_proactive_message_send_enabled() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_proactive_message_send_enabled() TO service_role;

COMMENT ON FUNCTION public.is_proactive_message_send_enabled() IS
  'Fail-closed service-only sender feature flag. Uses Vault poyozz_proactive_send_enabled, shared with opt-in scheduler.';

COMMIT;
