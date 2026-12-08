-- Account-scoped unread cue for AI-generated memory photos.
-- This keeps the album prompt consistent across desktop, mobile, and separate browsers.
CREATE TABLE IF NOT EXISTS public.memory_photo_album_notice_state (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  unread boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.memory_photo_album_notice_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.memory_photo_album_notice_state FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.memory_photo_album_notice_state TO authenticated;

DROP POLICY IF EXISTS memory_photo_album_notice_owner_all ON public.memory_photo_album_notice_state;
CREATE POLICY memory_photo_album_notice_owner_all
  ON public.memory_photo_album_notice_state
  FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);
