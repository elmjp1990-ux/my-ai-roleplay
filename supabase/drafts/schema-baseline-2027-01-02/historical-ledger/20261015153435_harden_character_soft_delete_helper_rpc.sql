-- Historical source archive: exact SQL statements from TEST ledger version 20261015153435 (harden_character_soft_delete_helper_rpc).
-- Captured 2027-01-02 from supabase_migrations.schema_migrations.statements.
-- DO NOT APPLY FROM THIS DRAFT DIRECTORY. Preserve this body when reconstructing history.

-- Keep the soft-delete guard inside the RLS policy rather than exposing a SECURITY DEFINER RPC.
ALTER POLICY "chat_sessions_no_new_deleted_character"
ON public.chat_sessions
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.characters AS c
    WHERE c.id = chat_sessions.character_id
      AND c.deleted_at IS NULL
  )
);

REVOKE EXECUTE ON FUNCTION public.character_is_not_soft_deleted(uuid) FROM PUBLIC, anon, authenticated;
