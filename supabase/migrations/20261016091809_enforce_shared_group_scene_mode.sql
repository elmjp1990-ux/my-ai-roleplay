-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261016091809 enforce_shared_group_scene_mode
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

ALTER TABLE public.chat_groups
  ADD CONSTRAINT chat_groups_scene_mode_shared_only
  CHECK (scene_mode = 'shared') NOT VALID;

COMMENT ON CONSTRAINT chat_groups_scene_mode_shared_only ON public.chat_groups IS
  'PersonaX group chats use one player-authored shared opening scene; separate-scene mode is not supported.';

CREATE OR REPLACE FUNCTION public.enforce_shared_group_scene_mode()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.scene_mode IS DISTINCT FROM 'shared' THEN
    RAISE EXCEPTION 'group_scene_mode_must_be_shared' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER chat_groups_shared_scene_mode_guard
BEFORE INSERT OR UPDATE OF scene_mode ON public.chat_groups
FOR EACH ROW EXECUTE FUNCTION public.enforce_shared_group_scene_mode();
