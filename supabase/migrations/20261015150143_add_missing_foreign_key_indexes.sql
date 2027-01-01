-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261015150143 add_missing_foreign_key_indexes
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

CREATE INDEX IF NOT EXISTS idx_ai_generation_records_session_id ON public.ai_generation_records (session_id);
CREATE INDEX IF NOT EXISTS idx_ai_generation_records_user_message_id ON public.ai_generation_records (user_message_id);
CREATE INDEX IF NOT EXISTS idx_character_private_info_author_id ON public.character_private_info (author_id);
CREATE INDEX IF NOT EXISTS idx_character_stories_character_id ON public.character_stories (character_id);
CREATE INDEX IF NOT EXISTS idx_characters_author_id ON public.characters (author_id);
CREATE INDEX IF NOT EXISTS idx_chat_group_members_character_id ON public.chat_group_members (character_id);
CREATE INDEX IF NOT EXISTS idx_chat_group_members_scene_id_group_id ON public.chat_group_members (scene_id, group_id);
CREATE INDEX IF NOT EXISTS idx_chat_group_messages_character_id ON public.chat_group_messages (character_id);
CREATE INDEX IF NOT EXISTS idx_chat_group_messages_scene_id_group_id ON public.chat_group_messages (scene_id, group_id);
CREATE INDEX IF NOT EXISTS idx_chat_group_turns_user_id ON public.chat_group_turns (user_id);
CREATE INDEX IF NOT EXISTS idx_chat_message_versions_edited_by ON public.chat_message_versions (edited_by);
CREATE INDEX IF NOT EXISTS idx_chat_turn_charges_assistant_message_id ON public.chat_turn_charges (assistant_message_id);
CREATE INDEX IF NOT EXISTS idx_chat_turn_charges_session_id ON public.chat_turn_charges (session_id);
CREATE INDEX IF NOT EXISTS idx_chat_turn_charges_user_message_id ON public.chat_turn_charges (user_message_id);
CREATE INDEX IF NOT EXISTS idx_chat_turn_events_user_id ON public.chat_turn_events (user_id);
CREATE INDEX IF NOT EXISTS idx_conversations_story_id ON public.conversations (story_id);
CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON public.conversations (user_id);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON public.messages (conversation_id);
