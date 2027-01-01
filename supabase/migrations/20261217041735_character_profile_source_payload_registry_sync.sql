-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261217041735 character_profile_source_payload_registry_sync
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

CREATE OR REPLACE FUNCTION public.character_profile_source_payload(
  p_character_id uuid,
  p_author_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payload jsonb;
BEGIN
  SELECT jsonb_build_object(
    'characters.name', COALESCE(c.name, ''),
    'characters.gender', COALESCE(c.gender, ''),
    'characters.age', COALESCE(c.age, ''),
    'characters.intro', COALESCE(c.intro, ''),
    'characters.race', COALESCE(c.race, ''),
    'characters.style', COALESCE(c.style, ''),
    'characters.phone_settings', COALESCE(c.phone_settings, '{}'::jsonb),
    'character_private_info.private_info', COALESCE(pi.private_info, ''),
    'character_private_info.personality_profile.coreTraits', COALESCE(pi.personality_profile -> 'coreTraits', 'null'::jsonb),
    'character_private_info.personality_profile.values', COALESCE(pi.personality_profile -> 'values', 'null'::jsonb),
    'character_private_info.personality_profile.speechStyle', COALESCE(pi.personality_profile -> 'speechStyle', 'null'::jsonb),
    'character_private_info.personality_profile.behaviorRules', COALESCE(pi.personality_profile -> 'behaviorRules', 'null'::jsonb),
    'character_private_info.personality_profile.likes', COALESCE(pi.personality_profile -> 'likes', 'null'::jsonb),
    'character_private_info.personality_profile.dislikes', COALESCE(pi.personality_profile -> 'dislikes', 'null'::jsonb),
    'character_private_info.personality_profile.boundaries', COALESCE(pi.personality_profile -> 'boundaries', 'null'::jsonb),
    'character_private_info.personality_profile.relationshipPacing', COALESCE(pi.personality_profile -> 'relationshipPacing', 'null'::jsonb),
    'character_private_info.personality_profile.occupation', COALESCE(pi.personality_profile -> 'occupation', 'null'::jsonb)
  )
  INTO v_payload
  FROM public.characters c
  LEFT JOIN public.character_private_info pi
    ON pi.character_id = c.id AND pi.author_id = c.author_id
  WHERE c.id = p_character_id
    AND c.author_id = p_author_id
    AND c.deleted_at IS NULL;

  IF v_payload IS NOT NULL AND octet_length(v_payload::text) > 65536 THEN
    RETURN jsonb_build_object('__profile_source_error', 'source_payload_too_large');
  END IF;

  RETURN v_payload;
END;
$$;

REVOKE ALL ON FUNCTION public.character_profile_source_payload(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.character_profile_source_payload(uuid, uuid)
  TO service_role;
