\set ON_ERROR_STOP on

DO $assertions$
DECLARE
  v_table text;
  v_privilege text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'author_follows',
    'chat_group_memory_photos',
    'chat_sessions',
    'conversations',
    'messages'
  ] LOOP
    FOREACH v_privilege IN ARRAY ARRAY[
      'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
    ] LOOP
      IF has_table_privilege('anon', format('public.%I', v_table), v_privilege) THEN
        RAISE EXCEPTION 'anon retained % on private table %', v_privilege, v_table;
      END IF;
    END LOOP;
  END LOOP;

  IF NOT has_column_privilege('anon', 'public.characters', 'name', 'SELECT')
     OR NOT has_column_privilege('anon', 'public.character_stories', 'story_name', 'SELECT') THEN
    RAISE EXCEPTION 'public anonymous SELECT columns were unexpectedly removed';
  END IF;

  IF has_column_privilege('anon', 'public.characters', 'personality_profile', 'SELECT')
     OR has_column_privilege('anon', 'public.characters', 'personality_profile', 'INSERT')
     OR has_column_privilege('anon', 'public.characters', 'personality_profile', 'UPDATE')
     OR has_column_privilege('anon', 'public.characters', 'personality_profile', 'REFERENCES') THEN
    RAISE EXCEPTION 'anon retained access to the sensitive character column';
  END IF;

  FOREACH v_table IN ARRAY ARRAY['characters', 'character_stories'] LOOP
    FOREACH v_privilege IN ARRAY ARRAY[
      'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
    ] LOOP
      IF has_table_privilege('anon', format('public.%I', v_table), v_privilege) THEN
        RAISE EXCEPTION 'anon retained % on public-read table %', v_privilege, v_table;
      END IF;
    END LOOP;
  END LOOP;

  FOREACH v_table IN ARRAY ARRAY[
    'author_follows',
    'chat_group_memory_photos',
    'chat_sessions',
    'conversations',
    'messages',
    'characters',
    'character_stories'
  ] LOOP
    IF NOT has_table_privilege('authenticated', format('public.%I', v_table), 'SELECT')
       OR NOT has_table_privilege('authenticated', format('public.%I', v_table), 'INSERT')
       OR NOT has_table_privilege('authenticated', format('public.%I', v_table), 'UPDATE') THEN
      RAISE EXCEPTION 'authenticated grants unexpectedly changed on %', v_table;
    END IF;
  END LOOP;
END;
$assertions$;

SET ROLE supabase_admin;
CREATE TABLE public.anon_default_acl_probe (id integer PRIMARY KEY);
RESET ROLE;

DO $default_acl_assertion$
BEGIN
  IF has_table_privilege('anon', 'public.anon_default_acl_probe', 'SELECT')
     OR has_table_privilege('anon', 'public.anon_default_acl_probe', 'INSERT')
     OR has_table_privilege('anon', 'public.anon_default_acl_probe', 'UPDATE')
     OR has_table_privilege('anon', 'public.anon_default_acl_probe', 'DELETE') THEN
    RAISE EXCEPTION 'new public tables still inherit anonymous privileges';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.anon_default_acl_probe', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated default privileges unexpectedly changed';
  END IF;
END;
$default_acl_assertion$;
