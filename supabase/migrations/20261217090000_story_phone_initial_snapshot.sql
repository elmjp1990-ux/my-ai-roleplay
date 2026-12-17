-- Initial Story Phone snapshots are created at session bootstrap, before any charged turn exists.
-- A null source_turn_id distinguishes this generated starter state from turn-derived updates.
ALTER TABLE public.story_phone_states
  ALTER COLUMN source_turn_id DROP NOT NULL;

COMMENT ON COLUMN public.story_phone_states.source_turn_id IS
  'Null for the generated initial Story Phone snapshot; populated for turn-derived snapshots.';
