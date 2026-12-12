-- Serialize account-deletion requests with paid memory-photo generation.
-- The lock is held until the outer enqueue transaction commits, including the
-- durable job insert. This closes the check-then-charge race without changing
-- the existing billing/idempotency implementation.
CREATE OR REPLACE FUNCTION private.guard_memory_photo_generation_against_account_deletion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'poyozz:account-deletion:' || NEW.owner_id::text,
      0
    )
  );

  IF EXISTS (
    SELECT 1
    FROM public.account_deletion_requests AS r
    WHERE r.user_id = NEW.owner_id
  ) THEN
    RAISE EXCEPTION 'account_deletion_pending' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.guard_memory_photo_generation_against_account_deletion()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS memory_photo_generation_deletion_lock
  ON public.memory_photo_generation_charges;

CREATE TRIGGER memory_photo_generation_deletion_lock
BEFORE INSERT ON public.memory_photo_generation_charges
FOR EACH ROW
EXECUTE FUNCTION private.guard_memory_photo_generation_against_account_deletion();

-- The deletion request takes the exact same per-owner transaction lock before
-- inserting its durable request. Therefore either:
--   (a) generation wins and its entire enqueue transaction commits first, or
--   (b) deletion wins and the generation charge trigger rejects the insert.
-- There is no interval in which a committed deletion request can be followed
-- by a newly accepted paid generation job.
CREATE OR REPLACE FUNCTION public.request_account_deletion()
RETURNS TABLE(requested_at timestamptz, scheduled_for timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_grace_period interval;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION '請先登入';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'poyozz:account-deletion:' || v_user_id::text,
      0
    )
  );

  SELECT s.grace_period
    INTO v_grace_period
  FROM public.account_deletion_settings AS s
  WHERE s.singleton = true;

  IF NOT FOUND OR v_grace_period IS NULL THEN
    RAISE EXCEPTION '帳號刪除期限尚未完成環境設定，請聯絡管理員';
  END IF;

  INSERT INTO public.account_deletion_requests (user_id, scheduled_for)
  VALUES (v_user_id, pg_catalog.statement_timestamp() + v_grace_period)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN QUERY
  SELECT r.requested_at, r.scheduled_for
  FROM public.account_deletion_requests AS r
  WHERE r.user_id = v_user_id;
END;
$function$;

COMMENT ON FUNCTION private.guard_memory_photo_generation_against_account_deletion() IS
  'Takes the account-deletion owner advisory transaction lock and rejects new memory-photo charges after a deletion request exists.';
