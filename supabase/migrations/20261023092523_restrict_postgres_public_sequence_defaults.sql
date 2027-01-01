-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261023092523 restrict_postgres_public_sequence_defaults
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- SECURITY-01-01 follow-up: prevent postgres-created public sequences from granting access by default.
-- Existing sequences are not modified by ALTER DEFAULT PRIVILEGES.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL PRIVILEGES ON SEQUENCES FROM anon, authenticated;
