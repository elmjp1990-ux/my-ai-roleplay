-- Restore the intended least-privilege column access on public.characters.
-- A later table-level GRANT reintroduced broad SELECT after the original
-- personality_profile restriction migration had already been recorded.
begin;

revoke select on table public.characters from public, anon, authenticated;
revoke select (personality_profile) on table public.characters from public, anon, authenticated;

grant select (
  id,
  author_id,
  name,
  title,
  gender,
  age,
  avatar_url,
  visibility,
  review_status,
  created_at,
  intro,
  race,
  style,
  tags,
  first_published_at,
  latest_eligible,
  rights_confirmed,
  deleted_at,
  deletion_reason,
  phone_settings,
  nsfw_workplace_warning,
  is_nsfw,
  avatar_video_path
) on table public.characters to anon, authenticated;

comment on column public.characters.personality_profile is
  'Legacy compatibility column. SELECT is revoked from PUBLIC, anon, and authenticated; authoritative author-only data lives in character_private_info.';

commit;
