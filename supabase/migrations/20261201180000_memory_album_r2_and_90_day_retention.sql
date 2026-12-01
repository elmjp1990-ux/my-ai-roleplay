-- PR #293: switch AI-generated memory photos to private Cloudflare R2
-- and enforce the user-facing 90-day retention period on the server.
ALTER TABLE public.chat_memory_photos
  ALTER COLUMN expires_at SET DEFAULT (now() + interval '90 days');

ALTER TABLE public.chat_memory_photos
  ADD COLUMN IF NOT EXISTS generation_model text,
  ADD COLUMN IF NOT EXISTS generation_cost_usd numeric(12,6);

ALTER TABLE public.chat_memory_photos
  DROP CONSTRAINT IF EXISTS chat_memory_photos_generation_cost_nonnegative;
ALTER TABLE public.chat_memory_photos
  ADD CONSTRAINT chat_memory_photos_generation_cost_nonnegative
  CHECK (generation_cost_usd IS NULL OR generation_cost_usd >= 0);

COMMENT ON COLUMN public.chat_memory_photos.generation_model IS
  'Image model slug used to create this private memory photo; no prompt or transcript is stored here.';
COMMENT ON COLUMN public.chat_memory_photos.generation_cost_usd IS
  'Provider-reported generation cost in USD when supplied by the image API.';

CREATE OR REPLACE FUNCTION public.enforce_chat_memory_photo_expiry()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.created_at := pg_catalog.now();
  NEW.expires_at := NEW.created_at + interval '90 days';
  NEW.status := 'active';
  NEW.deletion_attempts := 0;
  NEW.last_deletion_error := NULL;
  NEW.deleted_at := NULL;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_chat_memory_photo_expiry() FROM PUBLIC, anon, authenticated;

-- Bring existing album metadata in line with the new retention promise.
-- Existing earlier expiry dates are never extended.
UPDATE public.chat_memory_photos
SET expires_at = LEAST(expires_at, created_at + interval '90 days')
WHERE status = 'active' AND deleted_at IS NULL
  AND expires_at > created_at + interval '90 days';

CREATE INDEX IF NOT EXISTS chat_memory_photos_r2_expiry_retry_idx
  ON public.chat_memory_photos (expires_at, status)
  WHERE status IN ('active','deleting','delete_failed');
