-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261023092715 revoke_anon_public_sequence_access
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

REVOKE ALL PRIVILEGES ON SEQUENCE public.chat_turn_events_event_id_seq FROM anon;
REVOKE ALL PRIVILEGES ON SEQUENCE public.messages_sequence_order_seq FROM anon;
