-- Direct RPC regression for Story start eligibility.
-- Calls the SECURITY DEFINER function as authenticated users, not as postgres.

BEGIN;

INSERT INTO public.profiles(id, birthdate)
VALUES
  ('11111111-1111-4111-8111-111111111111', DATE '2010-01-01'),
  ('12121212-1212-4121-8121-121212121212', NULL),
  ('13131313-1313-4131-8131-131313131313', DATE '1990-01-01')
ON CONFLICT (id) DO UPDATE SET birthdate = EXCLUDED.birthdate;

INSERT INTO public.characters(id, author_id, name, visibility, review_status, is_nsfw)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222',
   'Public NSFW story fixture', 'public', 'approved', true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111',
   'Underage owned NSFW story fixture', 'private', 'draft', true),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '12121212-1212-4121-8121-121212121212',
   'Unverified owned NSFW story fixture', 'private', 'draft', true),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '13131313-1313-4131-8131-131313131313',
   'Adult owned NSFW story fixture', 'private', 'draft', true),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', '22222222-2222-4222-8222-222222222222',
   'Public non-NSFW story fixture', 'public', 'approved', false)
ON CONFLICT (id) DO UPDATE SET
  author_id = EXCLUDED.author_id,
  visibility = EXCLUDED.visibility,
  review_status = EXCLUDED.review_status,
  is_nsfw = EXCLUDED.is_nsfw,
  deleted_at = NULL;

SET LOCAL ROLE authenticated;

DO $$
BEGIN
  -- Underage account: public and author-owned NSFW Story starts must both fail.
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  IF public.character_can_start_chat('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') IS TRUE THEN
    RAISE EXCEPTION 'underage account unexpectedly passed public NSFW Story eligibility';
  END IF;
  IF public.character_can_start_chat('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') IS TRUE THEN
    RAISE EXCEPTION 'underage author unexpectedly passed own NSFW Story eligibility';
  END IF;
  IF public.character_can_start_chat('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee') IS NOT TRUE THEN
    RAISE EXCEPTION 'underage account was incorrectly blocked from non-NSFW public Story';
  END IF;

  -- Missing birthdate must fail closed for public and author-owned NSFW characters.
  PERFORM set_config('request.jwt.claim.sub', '12121212-1212-4121-8121-121212121212', true);
  IF public.character_can_start_chat('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') IS TRUE THEN
    RAISE EXCEPTION 'account without birthdate unexpectedly passed public NSFW Story eligibility';
  END IF;
  IF public.character_can_start_chat('cccccccc-cccc-4ccc-8ccc-cccccccccccc') IS TRUE THEN
    RAISE EXCEPTION 'author without birthdate unexpectedly passed own NSFW Story eligibility';
  END IF;

  -- Adult account retains access to both public and own NSFW Story characters.
  PERFORM set_config('request.jwt.claim.sub', '13131313-1313-4131-8131-131313131313', true);
  IF public.character_can_start_chat('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') IS NOT TRUE THEN
    RAISE EXCEPTION 'adult account was incorrectly blocked from public NSFW Story';
  END IF;
  IF public.character_can_start_chat('dddddddd-dddd-4ddd-8ddd-dddddddddddd') IS NOT TRUE THEN
    RAISE EXCEPTION 'adult author was incorrectly blocked from own NSFW Story';
  END IF;
END;
$$;

ROLLBACK;
