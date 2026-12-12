-- Rollback-only regression test for redacted whisper author and parent identity.
BEGIN;

INSERT INTO auth.users (id, raw_user_meta_data) VALUES
  ('90000000-0000-4000-8000-000000000181', '{"handle":"whisper-owner-test","name":"Whisper Owner"}'::jsonb),
  ('90000000-0000-4000-8000-000000000182', '{"handle":"whisper-root-test","name":"Whisper Root Author"}'::jsonb),
  ('90000000-0000-4000-8000-000000000183', '{"handle":"whisper-reply-test","name":"Whisper Reply Author"}'::jsonb),
  ('90000000-0000-4000-8000-000000000184', '{"handle":"whisper-stranger-test","name":"Whisper Stranger"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, handle, nickname) VALUES
  ('90000000-0000-4000-8000-000000000181', 'whisper-owner-test', 'Whisper Owner'),
  ('90000000-0000-4000-8000-000000000182', 'whisper-root-test', 'Whisper Root Author'),
  ('90000000-0000-4000-8000-000000000183', 'whisper-reply-test', 'Whisper Reply Author'),
  ('90000000-0000-4000-8000-000000000184', 'whisper-stranger-test', 'Whisper Stranger')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.characters (
  id, author_id, name, visibility, is_nsfw, review_status, rights_confirmed
) VALUES (
  '90000000-0000-4000-8000-000000000281',
  '90000000-0000-4000-8000-000000000181',
  'Whisper identity privacy fixture',
  'public', false, 'approved', true
);

INSERT INTO public.character_comments (
  id, character_id, author_id, content, parent_id, is_whisper, is_deleted
) VALUES
  ('90000000-0000-4000-8000-000000000381',
   '90000000-0000-4000-8000-000000000281',
   '90000000-0000-4000-8000-000000000182',
   'root secret fixture', NULL, true, false),
  ('90000000-0000-4000-8000-000000000382',
   '90000000-0000-4000-8000-000000000281',
   '90000000-0000-4000-8000-000000000183',
   'reply secret fixture', '90000000-0000-4000-8000-000000000381', true, false),
  ('90000000-0000-4000-8000-000000000383',
   '90000000-0000-4000-8000-000000000281',
   '90000000-0000-4000-8000-000000000183',
   'deleted reply secret fixture', '90000000-0000-4000-8000-000000000381', true, true);

-- A stranger must receive generic placeholders without author or parent UUIDs.
SELECT set_config('request.jwt.claim.sub', '90000000-0000-4000-8000-000000000184', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"90000000-0000-4000-8000-000000000184","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $stranger$
DECLARE
  v_rows integer;
BEGIN
  SELECT count(*) INTO v_rows
  FROM public.get_character_comments_safe('90000000-0000-4000-8000-000000000281')
  WHERE is_redacted
    AND author_id IS NULL
    AND parent_id IS NULL;
  IF v_rows <> 3 THEN
    RAISE EXCEPTION 'legacy safe RPC leaked whisper identity: expected 3 fully redacted rows, got %', v_rows;
  END IF;

  SELECT count(*) INTO v_rows
  FROM public.get_character_comments_safe_page('90000000-0000-4000-8000-000000000281', 10, 0)
  WHERE is_redacted
    AND author_id IS NULL
    AND parent_id IS NULL;
  IF v_rows <> 3 THEN
    RAISE EXCEPTION 'paged safe RPC leaked whisper identity: expected 3 fully redacted rows, got %', v_rows;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.get_character_comments_safe_page('90000000-0000-4000-8000-000000000281', 10, 0)
    WHERE (is_deleted AND content <> '該筆評論已被刪除')
       OR (NOT is_deleted AND content <> '這是一則悄悄話留言')
  ) THEN
    RAISE EXCEPTION 'stranger received original whisper content';
  END IF;
END;
$stranger$;

-- The original whisper author remains authorized to see the thread and its identities.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '90000000-0000-4000-8000-000000000182', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"90000000-0000-4000-8000-000000000182","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $root_author$
DECLARE
  v_author uuid;
  v_content text;
  v_redacted boolean;
BEGIN
  SELECT author_id, content, is_redacted INTO v_author, v_content, v_redacted
  FROM public.get_character_comments_safe_page('90000000-0000-4000-8000-000000000281', 10, 0)
  WHERE id='90000000-0000-4000-8000-000000000382';
  IF v_author IS DISTINCT FROM '90000000-0000-4000-8000-000000000183'::uuid
     OR v_content IS DISTINCT FROM 'reply secret fixture'
     OR v_redacted IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'whisper root author lost authorized reply access';
  END IF;
END;
$root_author$;

-- The character owner remains authorized to moderate the complete thread.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '90000000-0000-4000-8000-000000000181', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims',
  '{"sub":"90000000-0000-4000-8000-000000000181","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $character_owner$
DECLARE
  v_rows integer;
BEGIN
  SELECT count(*) INTO v_rows
  FROM public.get_character_comments_safe_page('90000000-0000-4000-8000-000000000281', 10, 0)
  WHERE content IN ('root secret fixture', 'reply secret fixture', '該筆評論已被刪除')
    AND author_id IS NOT NULL
    AND is_redacted IS FALSE;
  IF v_rows <> 3 THEN
    RAISE EXCEPTION 'character owner lost authorized whisper moderation access: %', v_rows;
  END IF;
END;
$character_owner$;

ROLLBACK;
