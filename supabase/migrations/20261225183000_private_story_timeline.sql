-- Private AI-only story timeline. It is deliberately excluded from player-facing
-- summary RPCs and remains available only to service-role generation workers.
ALTER TABLE public.ai_model_usage
  ADD COLUMN IF NOT EXISTS story_timeline jsonb;

ALTER TABLE public.chat_group_memory_summaries
  ADD COLUMN IF NOT EXISTS story_timeline jsonb;

COMMENT ON COLUMN public.ai_model_usage.story_timeline IS
  'Private cumulative story timeline for AI prompt continuity; never expose through player-facing summary RPCs.';
COMMENT ON COLUMN public.chat_group_memory_summaries.story_timeline IS
  'Private cumulative group story timeline for AI prompt continuity; never expose through player-facing summary RPCs.';

-- Preserve the character-phone clock at each completed turn so later summaries
-- can reconstruct elapsed story time instead of reusing only the latest clock.
ALTER TABLE public.chat_turn_charges
  ADD COLUMN IF NOT EXISTS story_time text;
ALTER TABLE public.chat_group_turns
  ADD COLUMN IF NOT EXISTS story_time text;
