-- Remove anonymous table privileges that have no matching anonymous write/read policy.
-- Keep the public SELECT paths on characters and character_stories intact.
-- Also stop supabase_admin's schema default ACL from granting every new public
-- table to anon; future public access must be granted intentionally per object.

BEGIN;

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon;

REVOKE ALL PRIVILEGES ON TABLE
  public.author_follows,
  public.chat_group_memory_photos,
  public.chat_sessions,
  public.conversations,
  public.messages
FROM anon;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.characters,
  public.character_stories
FROM anon;

-- Table-level REVOKE does not remove column-level grants. Remove every
-- anonymous column privilege from private tables, and remove only write /
-- reference privileges from the two public-read tables.
DO $revoke_anon_column_grants$
DECLARE
  v_grant record;
BEGIN
  FOR v_grant IN
    SELECT
      table_schema,
      table_name,
      column_name,
      privilege_type
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND grantee = 'anon'
      AND table_name IN (
        'author_follows',
        'chat_group_memory_photos',
        'chat_sessions',
        'conversations',
        'messages',
        'characters',
        'character_stories'
      )
      AND (
        table_name IN (
          'author_follows',
          'chat_group_memory_photos',
          'chat_sessions',
          'conversations',
          'messages'
        )
        OR privilege_type IN ('INSERT', 'UPDATE', 'REFERENCES')
      )
  LOOP
    EXECUTE format(
      'REVOKE %s (%I) ON TABLE %I.%I FROM anon',
      v_grant.privilege_type,
      v_grant.column_name,
      v_grant.table_schema,
      v_grant.table_name
    );
  END LOOP;
END;
$revoke_anon_column_grants$;

COMMIT;
