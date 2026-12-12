-- Enforce the client-side 2 MB video contract at the Storage boundary and
-- bind uploaded objects to an existing, active character owned by the caller.

DO $bucket$
DECLARE
  v_updated integer;
BEGIN
  UPDATE storage.buckets
  SET file_size_limit = 2097152,
      allowed_mime_types = ARRAY['video/mp4', 'video/webm']::text[]
  WHERE id = 'character-avatar-videos';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'character_avatar_videos_bucket_missing';
  END IF;
END;
$bucket$;

DROP POLICY IF EXISTS "Character video owner upload" ON storage.objects;
CREATE POLICY "Character video owner upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'character-avatar-videos'
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  AND (storage.foldername(name))[2] IS NOT NULL
  AND name ~* (
    '^' || (SELECT auth.uid())::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](mp4|webm)$'
  )
  AND public.account_is_active()
  AND EXISTS (
    SELECT 1
    FROM public.characters c
    WHERE c.id::text = (storage.foldername(name))[2]
      AND c.author_id = (SELECT auth.uid())
      AND c.deleted_at IS NULL
      AND (
        c.is_nsfw IS NOT TRUE
        OR private.current_user_is_adult()
      )
  )
);

DROP POLICY IF EXISTS "Character video owner update" ON storage.objects;
CREATE POLICY "Character video owner update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'character-avatar-videos'
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  AND (storage.foldername(name))[2] IS NOT NULL
  AND name ~* (
    '^' || (SELECT auth.uid())::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](mp4|webm)$'
  )
  AND public.account_is_active()
  AND EXISTS (
    SELECT 1
    FROM public.characters c
    WHERE c.id::text = (storage.foldername(name))[2]
      AND c.author_id = (SELECT auth.uid())
      AND c.deleted_at IS NULL
      AND (
        c.is_nsfw IS NOT TRUE
        OR private.current_user_is_adult()
      )
  )
)
WITH CHECK (
  bucket_id = 'character-avatar-videos'
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  AND (storage.foldername(name))[2] IS NOT NULL
  AND name ~* (
    '^' || (SELECT auth.uid())::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](mp4|webm)$'
  )
  AND public.account_is_active()
  AND EXISTS (
    SELECT 1
    FROM public.characters c
    WHERE c.id::text = (storage.foldername(name))[2]
      AND c.author_id = (SELECT auth.uid())
      AND c.deleted_at IS NULL
      AND (
        c.is_nsfw IS NOT TRUE
        OR private.current_user_is_adult()
      )
  )
);
