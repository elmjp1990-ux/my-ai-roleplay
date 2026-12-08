-- Resolve memory-photo wallet entries to a human-readable chat label without changing ledger idempotency keys.
CREATE OR REPLACE FUNCTION public.get_my_memory_photo_transaction_chat_names()
RETURNS TABLE(reference_id text, chat_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.request_id::text,
    CASE
      WHEN c.chat_type = 'single' THEN COALESCE(NULLIF(s.character_name, ''), '角色') || '聊天室'
      ELSE COALESCE(NULLIF(g.name, ''), '群組聊天室')
    END
  FROM public.memory_photo_generation_charges AS c
  LEFT JOIN public.chat_sessions AS s
    ON c.chat_type = 'single' AND s.id = c.chat_id AND s.user_id = c.owner_id
  LEFT JOIN public.chat_groups AS g
    ON c.chat_type = 'group' AND g.id = c.chat_id AND g.owner_id = c.owner_id
  WHERE c.owner_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.wallet_transactions AS wt
      WHERE wt.user_id = c.owner_id
        AND wt.reference_id = c.request_id::text
        AND wt.biz_type IN ('memory_photo_generation_charge', 'memory_photo_generation_refund')
    );
$$;
REVOKE ALL ON FUNCTION public.get_my_memory_photo_transaction_chat_names() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_memory_photo_transaction_chat_names() TO authenticated;
