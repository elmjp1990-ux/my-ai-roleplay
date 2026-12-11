-- Disposable fixture for anonymous table privilege hardening.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END;
$roles$;

CREATE TABLE public.author_follows (id integer PRIMARY KEY, payload text);
CREATE TABLE public.chat_group_memory_photos (id integer PRIMARY KEY, payload text);
CREATE TABLE public.chat_sessions (id integer PRIMARY KEY, payload text);
CREATE TABLE public.conversations (id integer PRIMARY KEY, payload text);
CREATE TABLE public.messages (id integer PRIMARY KEY, payload text);
CREATE TABLE public.characters (id integer PRIMARY KEY, name text, personality_profile text);
CREATE TABLE public.character_stories (id integer PRIMARY KEY, story_name text, opening_message text);

GRANT ALL PRIVILEGES ON TABLE
  public.author_follows,
  public.chat_group_memory_photos,
  public.chat_sessions,
  public.conversations,
  public.messages
TO anon;

GRANT INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.characters,
  public.character_stories
TO anon;

REVOKE SELECT ON TABLE public.characters, public.character_stories FROM anon;
GRANT SELECT (id, name) ON public.characters TO anon;
GRANT SELECT (id, story_name, opening_message) ON public.character_stories TO anon;
GRANT INSERT (id, name, personality_profile), UPDATE (id, name, personality_profile),
  REFERENCES (id, name, personality_profile) ON public.characters TO anon;
GRANT INSERT (id, story_name, opening_message), UPDATE (id, story_name, opening_message),
  REFERENCES (id, story_name, opening_message) ON public.character_stories TO anon;

GRANT ALL PRIVILEGES ON TABLE
  public.author_follows,
  public.chat_group_memory_photos,
  public.chat_sessions,
  public.conversations,
  public.messages,
  public.characters,
  public.character_stories
TO authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO authenticated;
GRANT CREATE ON SCHEMA public TO supabase_admin;
