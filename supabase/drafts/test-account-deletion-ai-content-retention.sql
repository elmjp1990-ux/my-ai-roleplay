-- DRAFT TEST — run only inside the disposable schema replay transaction.
DO $ai_archive_retention$
DECLARE
  v_batch_expired uuid := pg_catalog.gen_random_uuid();
  v_batch_future uuid := pg_catalog.gen_random_uuid();
  v_expired_item uuid := pg_catalog.gen_random_uuid();
  v_future_item uuid := pg_catalog.gen_random_uuid();
  v_wallet_item uuid := pg_catalog.gen_random_uuid();
  v_purged integer;
  v_payload jsonb;
BEGIN
  INSERT INTO public.account_deletion_archive_batches (
    id, target_user_id, status, requested_at, scheduled_for, completed_at,
    attempt_count, started_at, created_at, updated_at
  ) VALUES
    (v_batch_expired, pg_catalog.gen_random_uuid(), 'completed',
     now() - interval '40 days', now() - interval '31 days',
     now() - interval '31 days', 1, now() - interval '31 days',
     now() - interval '31 days', now()),
    (v_batch_future, pg_catalog.gen_random_uuid(), 'completed',
     now() - interval '1 day', now() - interval '1 day',
     now() - interval '1 day', 1, now() - interval '1 day',
     now() - interval '1 day', now());

  INSERT INTO public.account_deletion_archive_items (
    id, batch_id, source_table, source_record_id, payload
  ) VALUES
    (v_expired_item, v_batch_expired, 'ai_generation_records', 'synthetic-ai-expired',
     '{"id":"synthetic-ai-expired","user_id":"synthetic-user","session_id":"synthetic-session","user_message_id":"synthetic-user-message","assistant_message_id":"synthetic-assistant-message","request_id":"synthetic-request","original_content":"PRIVATE RAW PROMPT AND RESPONSE","status":"completed","created_at":"2026-01-01T00:00:00Z"}'::jsonb),
    (v_future_item, v_batch_future, 'ai_generation_records', 'synthetic-ai-future',
     '{"id":"synthetic-ai-future","user_id":"synthetic-user","session_id":"synthetic-session","request_id":"synthetic-request","original_content":"NOT YET EXPIRED","status":"completed"}'::jsonb),
    (v_wallet_item, v_batch_expired, 'wallet_transactions', 'synthetic-wallet',
     '{"id":"synthetic-wallet","amount":20,"currency":"silver","reference":"synthetic"}'::jsonb);

  SELECT count(*) INTO v_purged
  FROM public.account_deletion_archive_items
  WHERE id = v_expired_item AND retention_until <= now();
  IF v_purged <> 1 THEN
    RAISE EXCEPTION 'expired_ai_archive_retention_deadline_missing';
  END IF;

  v_purged := public.purge_expired_account_deletion_ai_generation_content(10);
  IF v_purged <> 1 THEN
    RAISE EXCEPTION 'expired_ai_archive_content_not_purged';
  END IF;

  SELECT payload INTO v_payload
  FROM public.account_deletion_archive_items WHERE id = v_expired_item;
  IF v_payload ?| ARRAY[
    'original_content','user_id','session_id','user_message_id','assistant_message_id'
  ] THEN
    RAISE EXCEPTION 'expired_ai_archive_kept_content_or_account_linkage';
  END IF;
  IF v_payload->>'id' <> 'synthetic-ai-expired'
     OR v_payload->>'request_id' <> 'synthetic-request'
     OR v_payload->>'status' <> 'completed'
     OR v_payload->>'created_at' IS NULL THEN
    RAISE EXCEPTION 'expired_ai_archive_minimal_metadata_not_preserved';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_archive_items
    WHERE id = v_future_item AND payload ? 'original_content'
      AND payload->>'original_content' = 'NOT YET EXPIRED'
  ) THEN
    RAISE EXCEPTION 'future_ai_archive_purged_too_early';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_deletion_archive_items
    WHERE id = v_wallet_item AND payload->>'amount' = '20'
  ) THEN
    RAISE EXCEPTION 'wallet_evidence_was_modified';
  END IF;

  -- Idempotent second pass must not alter or count the already-redacted row.
  v_purged := public.purge_expired_account_deletion_ai_generation_content(10);
  IF v_purged <> 0 THEN
    RAISE EXCEPTION 'ai_archive_redaction_not_idempotent';
  END IF;

  DELETE FROM public.account_deletion_archive_items
  WHERE id IN (v_expired_item, v_future_item, v_wallet_item);
  DELETE FROM public.account_deletion_archive_batches
  WHERE id IN (v_batch_expired, v_batch_future);
END;
$ai_archive_retention$;
