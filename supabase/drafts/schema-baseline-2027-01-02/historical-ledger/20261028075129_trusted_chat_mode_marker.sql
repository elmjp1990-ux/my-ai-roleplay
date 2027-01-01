-- Historical source archive: exact SQL statements from TEST ledger version 20261028075129 (trusted_chat_mode_marker).
-- Captured 2027-01-02 from supabase_migrations.schema_migrations.statements.
-- DO NOT APPLY FROM THIS DRAFT DIRECTORY. Preserve this body when reconstructing history.

ALTER TABLE public.chat_sessions
  ADD COLUMN IF NOT EXISTS chat_mode text NOT NULL DEFAULT 'story';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chat_sessions_chat_mode_check'
      AND conrelid = 'public.chat_sessions'::regclass
  ) THEN
    ALTER TABLE public.chat_sessions
      ADD CONSTRAINT chat_sessions_chat_mode_check
      CHECK (chat_mode IN ('story', 'encounter'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS chat_sessions_user_mode_active_idx
  ON public.chat_sessions (user_id, chat_mode, created_at DESC)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN public.chat_sessions.chat_mode IS
  'Trusted server-assigned mode. Existing sessions default to story; clients must never be allowed to upgrade a session to encounter mode.';

REVOKE UPDATE (chat_mode) ON TABLE public.chat_sessions FROM anon, authenticated;
