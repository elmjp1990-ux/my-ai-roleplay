-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261016100806 allow_users_to_read_own_chat_turn_charges
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

create policy "chat_turn_charges_owner_select" on public.chat_turn_charges for select to authenticated using (user_id = (select auth.uid()) and (select public.account_is_active()));
