
-- Group Story AI summaries are owner-scoped and editable regardless of suggested length.
INSERT INTO auth.users(id) VALUES
 ('10000000-0000-4000-8000-000000000009'),
 ('10000000-0000-4000-8000-000000000010')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.chat_groups(id,owner_id,name,scene_mode) VALUES
 ('20000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000009','memory-summary','shared');
INSERT INTO public.chat_group_turns(id,group_id,user_id,request_key,request_content,status,created_at)
SELECT
 ('51000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 '20000000-0000-4000-8000-000000000009',
 '10000000-0000-4000-8000-000000000009',
 ('52000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 'group summary test turn '||n,
 'completed',
 now() + (n||' seconds')::interval
FROM generate_series(1,20) n;

INSERT INTO public.chat_group_messages(group_id,turn_id,sequence_no,speaker_type,content,speaker_snapshot)
SELECT
 '20000000-0000-4000-8000-000000000009'::uuid,
 t.id,0,'user',t.request_content,'{"name":"玩家"}'::jsonb
FROM public.chat_group_turns t
WHERE t.group_id='20000000-0000-4000-8000-000000000009'
UNION ALL
SELECT
 '20000000-0000-4000-8000-000000000009'::uuid,
 t.id,1,'character','角色回應：已確認本回合的調查進度。','{"name":"角色A"}'::jsonb
FROM public.chat_group_turns t
WHERE t.group_id='20000000-0000-4000-8000-000000000009';

SET ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',false);
INSERT INTO public.chat_group_memory_summaries(
  group_id,user_id,batch_number,source_turn_ids,summary,status,model,processed_at,memory_state
)
SELECT
 '20000000-0000-4000-8000-000000000009',
 '10000000-0000-4000-8000-000000000009',
 batch_number,array_agg(id ORDER BY created_at),
 CASE batch_number
   WHEN 1 THEN repeat('普',1000)
   WHEN 2 THEN repeat('普',1000)
   WHEN 3 THEN repeat('重',9000)
   ELSE ''
 END,
 'completed','openai/gpt-oss-20b',now(),
 CASE WHEN batch_number=4 THEN 'evicted' ELSE 'included' END
FROM (
 SELECT id,created_at,((row_number() OVER (ORDER BY created_at)-1)/5+1)::integer AS batch_number
 FROM public.chat_group_turns
 WHERE group_id='20000000-0000-4000-8000-000000000009'
) batches
GROUP BY batch_number;
UPDATE public.chat_group_memory_summaries SET important=true WHERE group_id='20000000-0000-4000-8000-000000000009' AND batch_number=3;
SELECT public.apply_group_memory_capacity('20000000-0000-4000-8000-000000000009',3);
UPDATE public.chat_group_memory_summaries SET summary=repeat('新',2000),memory_state='included' WHERE group_id='20000000-0000-4000-8000-000000000009' AND batch_number=4;
SELECT public.apply_group_memory_capacity('20000000-0000-4000-8000-000000000009',4);
DO $test$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.chat_group_memory_summaries
  WHERE group_id='20000000-0000-4000-8000-000000000009'
    AND batch_number IN (1,2,4) AND status='completed'
    AND memory_state='evicted' AND summary='';
  IF v_count<>3 THEN RAISE EXCEPTION 'eviction/discard must retain completed usage rows and clear only summary text: %',v_count; END IF;
  SELECT count(*) INTO v_count FROM public.chat_group_memory_summaries
  WHERE group_id='20000000-0000-4000-8000-000000000009' AND batch_number=3 AND memory_state='included' AND important=true;
  IF v_count<>1 THEN RAISE EXCEPTION 'important summary should be protected from eviction'; END IF;
  SELECT count(*) INTO v_count FROM public.chat_group_memory_summaries
  WHERE group_id='20000000-0000-4000-8000-000000000009' AND batch_number=4 AND memory_state='evicted' AND summary='';
  IF v_count<>1 THEN RAISE EXCEPTION 'discarded summary must remain discarded after capacity is freed'; END IF;
END $test$;

RESET ROLE;
RESET request.jwt.claim.role;
RESET request.jwt.claim.sub;

-- Seed another user's long Story summary before switching to the authenticated role.
INSERT INTO public.ai_model_usage(session_id,user_id,generation_type,batch_number,status,summary,memory_state)
VALUES (
 '71000000-0000-4000-8000-000000000001',
 '70000000-0000-4000-8000-000000000001',
 'memory_summary',1,'completed',repeat('故事摘要',2250),'included'
);

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',false);
DO $group_owner_edit$
DECLARE v_count integer; v_important boolean; v_edited boolean;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.get_group_memory_summaries('20000000-0000-4000-8000-000000000009');
  IF v_count<>1 THEN RAISE EXCEPTION 'only the important summary should remain after capacity eviction: %',v_count; END IF;
  SELECT count(*) INTO v_count
  FROM public.get_group_memory_summaries('20000000-0000-4000-8000-000000000009');
  IF v_count<>1 THEN RAISE EXCEPTION 'only the important summary should remain visible: %',v_count; END IF;
  IF public.update_group_memory_summary(
    '20000000-0000-4000-8000-000000000009',3,repeat('保',7000)
  ) IS DISTINCT FROM true THEN RAISE EXCEPTION 'group summary capacity release failed'; END IF;
  SELECT count(*) INTO v_count
  FROM public.get_group_memory_summaries('20000000-0000-4000-8000-000000000009');
  IF v_count<>1 THEN RAISE EXCEPTION 'discarded summary must not be auto-inserted after owner edit: %',v_count; END IF;
  IF public.update_group_memory_summary(
    '20000000-0000-4000-8000-000000000009',3,
    '玩家與角色A完成首次調查，建立明確分工並確認互相信任，雙方約定隔天前往車站追查失竊物品，並保留尚未解開的線索作為下一段故事的起點。'
  ) IS DISTINCT FROM true THEN RAISE EXCEPTION 'group summary edit failed'; END IF;
  IF public.update_group_memory_summary(
    '20000000-0000-4000-8000-000000000009',3,'週六一起去泡湯。'
  ) IS DISTINCT FROM true THEN RAISE EXCEPTION 'short group summary was rejected'; END IF;
  IF public.update_group_memory_summary(
    '20000000-0000-4000-8000-000000000009',3,repeat('長摘要測試內容',30)
  ) IS DISTINCT FROM true THEN RAISE EXCEPTION 'long group summary was rejected'; END IF;
  SELECT bool_or(important),bool_or(user_edited)
  INTO v_important,v_edited
  FROM public.get_group_memory_summaries('20000000-0000-4000-8000-000000000009');
  IF NOT v_important OR NOT v_edited THEN RAISE EXCEPTION 'group summary edits were not persisted'; END IF;
  IF public.update_group_memory_summary(
    '20000000-0000-4000-8000-000000000009',3,repeat('保',9000)
  ) IS DISTINCT FROM true THEN RAISE EXCEPTION 'owner could not persist a summary near the capacity limit'; END IF;
END $group_owner_edit$;

-- Story owner A has a long summary. User B must get false before the RPC reads its length.
SELECT set_config('request.jwt.claim.sub','70000000-0000-4000-8000-000000000002',false);
DO $story_non_owner$
BEGIN
  IF public.update_story_memory_summary(
    '71000000-0000-4000-8000-000000000001',2,repeat('外部探測',500)
  ) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'non-owner Story summary edit must return false before aggregate read';
  END IF;
END $story_non_owner$;

SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000010',false);
DO $group_non_owner$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.get_group_memory_summaries('20000000-0000-4000-8000-000000000009');
  IF v_count<>0 THEN RAISE EXCEPTION 'group summary leaked to a non-owner'; END IF;
  IF public.set_group_memory_summary_important(
    '20000000-0000-4000-8000-000000000009',1,true
  ) IS DISTINCT FROM false THEN RAISE EXCEPTION 'non-owner changed group summary important state'; END IF;
  IF public.update_group_memory_summary(
    '20000000-0000-4000-8000-000000000009',4,repeat('外部探測',500)
  ) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'non-owner Group summary edit must return false before aggregate read';
  END IF;
END $group_non_owner$;
RESET ROLE;
