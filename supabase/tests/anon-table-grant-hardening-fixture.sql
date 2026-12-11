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
  public.messages,
  public.characters,
  public.character_stories
TO anon, authenticated;

-- Model the current overly broad column-level grants on legacy and public tables.
GRANT SELECT, INSERT, UPDATE, REFERENCES ON
  public.author_follows (id, payload),
  public.chat_group_memory_photos (id, payload),
  public.chat_sessions (id, payload),
  public.conversations (id, payload),
  public.messages (id, payload),
  public.characters (id, name, personality_profile),
  public.character_stories (id, story_name, opening_message)
TO anon;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO anon;
