-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261121040852 character_age_as_text_trigger_safe
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Character ages are descriptive role-card text, not a numeric age-gate input.
-- Existing integer values remain unchanged as text (for example, 28 -> '28').
-- Account adult access is enforced independently through profiles.birthdate.
-- Temporarily drop the dependent trigger because PostgreSQL blocks changing a
-- trigger-column type while it is referenced by the trigger definition.
DROP TRIGGER IF EXISTS characters_enqueue_encounter_schedule_ai ON public.characters;

ALTER TABLE public.characters
  ALTER COLUMN age TYPE text
  USING age::text;

COMMENT ON COLUMN public.characters.age IS
  'Creator-provided descriptive character age text; adult account eligibility is enforced using profiles.birthdate.';

CREATE TRIGGER characters_enqueue_encounter_schedule_ai
AFTER INSERT OR UPDATE OF author_id, name, title, intro, race, style, gender, age, tags, personality_profile, visibility, review_status, rights_confirmed, deleted_at
ON public.characters
FOR EACH ROW
EXECUTE FUNCTION public.on_encounter_character_visibility_changed();
