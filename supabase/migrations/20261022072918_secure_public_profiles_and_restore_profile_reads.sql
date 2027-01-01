-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261022072918 secure_public_profiles_and_restore_profile_reads
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Keep private profile fields behind owner-only access and the existing private-profile RPC.
DROP POLICY IF EXISTS "公開檢視個人檔案" ON public.profiles;
DROP POLICY IF EXISTS "使用者只能讀取自己的檔案" ON public.profiles;
CREATE POLICY "使用者只能讀取自己的檔案"
  ON public.profiles FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = id);

GRANT SELECT ON TABLE public.profiles TO authenticated;

-- Public author cards need only these non-sensitive fields; never expose birthdate/persona_presets.
CREATE OR REPLACE VIEW public.public_profiles AS
  SELECT id, handle, nickname, avatar_url, bio, follower_count
  FROM public.profiles;

GRANT SELECT ON TABLE public.public_profiles TO anon, authenticated;
