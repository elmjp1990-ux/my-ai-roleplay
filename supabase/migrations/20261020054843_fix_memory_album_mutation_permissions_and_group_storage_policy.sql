-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261020054843 fix_memory_album_mutation_permissions_and_group_storage_policy
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

GRANT UPDATE ON TABLE public.chat_memory_photos TO authenticated;

DROP POLICY IF EXISTS memory_photo_objects_insert_owner ON storage.objects;
CREATE POLICY memory_photo_objects_insert_owner
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'personax-memory-photos'
  AND split_part(name, '/', 1) = (SELECT auth.uid())::text
  AND (
    (
      split_part(name, '/', 2) = 'single'
      AND EXISTS (
        SELECT 1
        FROM public.chat_sessions s
        WHERE s.id::text = split_part(storage.objects.name, '/', 3)
          AND s.user_id = (SELECT auth.uid())
          AND s.deleted_at IS NULL
      )
    )
    OR
    (
      split_part(name, '/', 2) = 'group'
      AND EXISTS (
        SELECT 1
        FROM public.chat_groups g
        WHERE g.id::text = split_part(storage.objects.name, '/', 3)
          AND g.owner_id = (SELECT auth.uid())
          AND g.archived_at IS NULL
      )
    )
  )
);
