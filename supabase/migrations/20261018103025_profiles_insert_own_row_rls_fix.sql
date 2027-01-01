-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018103025 profiles_insert_own_row_rls_fix
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

create policy "使用者僅能建立自己的個人檔案" on public.profiles for insert to authenticated with check (auth.uid() = id and account_is_active());
