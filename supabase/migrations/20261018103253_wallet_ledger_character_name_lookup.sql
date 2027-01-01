-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261018103253 wallet_ledger_character_name_lookup
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

create or replace function public.get_my_wallet_transaction_character_names()
returns table(reference_id text, character_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select wt.reference_id, coalesce(cs.character_name, cs.character_snapshot ->> 'name', '未知角色') as character_name
  from public.wallet_transactions wt
  join public.chat_turn_charges c on c.turn_id::text = wt.reference_id
  join public.chat_sessions cs on cs.id = c.session_id
  where wt.user_id = auth.uid()
    and wt.biz_type in ('chat_turn_charge', 'chat_turn_refund')
    and cs.user_id = auth.uid()
    and cs.deleted_at is null;
$$;
revoke all on function public.get_my_wallet_transaction_character_names() from public, anon;
grant execute on function public.get_my_wallet_transaction_character_names() to authenticated;
