-- Direct RPC regression: NSFW group members require an adult profile.
-- This test deliberately bypasses all client-side visibility filters.

DO $$
DECLARE
  v_user_id uuid := '11111111-1111-4111-8111-111111111111';
  v_author_id uuid := '22222222-2222-4222-8222-222222222222';
  v_nsfw_character uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_group_id uuid;
  v_snapshot jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', v_user_id::text, true);

  INSERT INTO public.profiles(id, birthdate)
  VALUES (v_user_id, DATE '2010-01-01')
  ON CONFLICT (id) DO UPDATE SET birthdate = EXCLUDED.birthdate;

  INSERT INTO public.characters(id, author_id, name, visibility, is_nsfw)
  VALUES (v_nsfw_character, v_author_id, 'NSFW group gate fixture', 'public', true)
  ON CONFLICT (id) DO UPDATE SET
    visibility = EXCLUDED.visibility,
    is_nsfw = EXCLUDED.is_nsfw,
    deleted_at = NULL;

  -- Underage profile must be rejected even when the RPC is called directly.
  BEGIN
    PERFORM public.create_chat_group(
      'Underage NSFW group must fail',
      'World',
      'shared',
      '[{"name":"Scene","description":"Test"}]'::jsonb,
      jsonb_build_array(jsonb_build_object('character_id', v_nsfw_character::text, 'scene_position', 1))
    );
    RAISE EXCEPTION 'underage account unexpectedly created a group with an NSFW character';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  IF EXISTS (
    SELECT 1 FROM public.chat_groups
    WHERE owner_id = v_user_id AND name = 'Underage NSFW group must fail'
  ) THEN
    RAISE EXCEPTION 'failed underage group creation left a partial group behind';
  END IF;

  -- A missing birthdate must not be treated as adult verification.
  UPDATE public.profiles SET birthdate = NULL WHERE id = v_user_id;
  BEGIN
    PERFORM public.create_chat_group(
      'Unverified NSFW group must fail',
      'World',
      'shared',
      '[{"name":"Scene","description":"Test"}]'::jsonb,
      jsonb_build_array(jsonb_build_object('character_id', v_nsfw_character::text, 'scene_position', 1))
    );
    RAISE EXCEPTION 'account without birthdate unexpectedly created a group with an NSFW character';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- Adult profile retains the intended ability to create the same group.
  UPDATE public.profiles SET birthdate = DATE '1990-01-01' WHERE id = v_user_id;
  v_group_id := public.create_chat_group(
    'Adult NSFW group is allowed',
    'World',
    'shared',
    '[{"name":"Scene","description":"Test"}]'::jsonb,
    jsonb_build_array(jsonb_build_object('character_id', v_nsfw_character::text, 'scene_position', 1))
  );

  SELECT gm.character_snapshot INTO v_snapshot
  FROM public.chat_group_members gm
  WHERE gm.group_id = v_group_id
    AND gm.character_id = v_nsfw_character;

  IF v_snapshot->>'id' IS DISTINCT FROM v_nsfw_character::text THEN
    RAISE EXCEPTION 'adult account could not create the expected NSFW group member snapshot';
  END IF;
END;
$$;
