-- Historical source archive: exact SQL statements from TEST ledger version 20261124092533 (20261124170000_preserve_jiang_chengyuan_existing_schedule_without_ai).
-- Captured 2027-01-02 from supabase_migrations.schema_migrations.statements.
-- DO NOT APPLY FROM THIS DRAFT DIRECTORY. Preserve this body when reconstructing history.

-- Preserve Jiang Chenyuan's existing AI schedules without another provider call.
-- The previous worldview migration re-queued this character solely because the
-- source payload version gained an empty legacy worldview_tags array.
-- Keep all 96 existing schedule rows; only map the nine generic indoor-work rows
-- to the already-enabled high-end apartment scene so the character can appear.
BEGIN;

DO $repair$
DECLARE
  v_character_id uuid := '19000b3d-6a0a-4266-8248-4acafab82305';
  v_generic_rows integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.characters
    WHERE id = v_character_id
      AND name = '江辰遠'
      AND visibility = 'public'
      AND review_status = 'approved'
      AND rights_confirmed IS TRUE
      AND deleted_at IS NULL
  ) THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_generic_rows
  FROM public.character_schedules
  WHERE character_id = v_character_id
    AND source_type = 'ai'
    AND is_active IS TRUE
    AND location_description = '工地'
    AND is_outdoor IS FALSE;

  IF v_generic_rows <> 9 THEN
    RAISE EXCEPTION 'jiang_chengyuan_expected_9_generic_indoor_work_rows_got_%', v_generic_rows;
  END IF;

  UPDATE public.character_schedules
  SET location_description = '高級公寓',
      location_key = 'luxury-apartment',
      updated_at = pg_catalog.now()
  WHERE character_id = v_character_id
    AND source_type = 'ai'
    AND is_active IS TRUE
    AND location_description = '工地'
    AND is_outdoor IS FALSE;

  UPDATE public.encounter_schedule_generation_jobs
  SET status = 'cancelled',
      last_error_code = 'preserved_existing_schedule_no_ai',
      lease_token = NULL,
      lease_expires_at = NULL,
      completed_at = NULL,
      updated_at = pg_catalog.now()
  WHERE character_id = v_character_id
    AND status = 'pending'
    AND attempt_count = 0
    AND source_hash = '19c71030f2835739a1b4e9c57df7f083'
    AND last_completed_source_hash = '4424703d84484c1cff255c8bb0d37e15';
END;
$repair$;

COMMIT;
