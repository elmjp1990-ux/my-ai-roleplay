-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234319 20261227190000_seed_relationship_checkin_templates
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Add the routine, non-event proactive message pool.
-- 100 curated variants (25 authored cores x 4 tones), no model/provider call.
BEGIN;

ALTER TABLE public.proactive_message_event_catalog
  DROP CONSTRAINT IF EXISTS proactive_message_event_catalog_recurrence_check;
ALTER TABLE public.proactive_message_event_catalog
  ADD CONSTRAINT proactive_message_event_catalog_recurrence_check
  CHECK (recurrence IN ('annual_fixed','taiwan_calendar','player_birthday','system_interval'));

ALTER TABLE public.proactive_message_event_catalog
  DROP CONSTRAINT IF EXISTS proactive_message_event_catalog_check;
ALTER TABLE public.proactive_message_event_catalog
  ADD CONSTRAINT proactive_message_event_catalog_schedule_check
  CHECK (
    (recurrence='annual_fixed' AND month_number BETWEEN 1 AND 12 AND day_number BETWEEN 1 AND 31)
    OR (recurrence IN ('taiwan_calendar','player_birthday','system_interval')
        AND month_number IS NULL AND day_number IS NULL)
  );

INSERT INTO public.proactive_message_event_catalog
  (event_key,display_name,recurrence,month_number,day_number)
VALUES
  ('relationship_checkin','日常主動關心','system_interval',NULL,NULL)
ON CONFLICT (event_key) DO UPDATE
SET display_name=EXCLUDED.display_name,recurrence=EXCLUDED.recurrence,
    month_number=NULL,day_number=NULL,updated_at=clock_timestamp();

DO $seed_relationship_checkin$
DECLARE
  cores text[] := ARRAY[
    '剛剛想到你，想問問今天過得怎麼樣。',
    '今天有沒有遇到什麼讓你覺得不錯的小事？',
    '忙了一整天的話，記得留點時間休息。',
    '路過一件有趣的事，第一個念頭就是想跟你分享。',
    '不知道你現在在做什麼，希望一切都順利。',
    '今天的心情還好嗎？不想說也沒關係。',
    '想起上次聊到的事，後來有新的進展嗎？',
    '如果今天有點累，就先把步調放慢一些。',
    '剛好有一小段空檔，想來跟你說說話。',
    '今天有吃到喜歡的東西嗎？',
    '最近有沒有什麼想做、卻還沒找到時間的事？',
    '不必每一天都很精彩，平安順利也很好。',
    '剛剛聽到一首歌，覺得你或許會喜歡。',
    '今天的天氣讓人想出去走走，你那邊還好嗎？',
    '如果有煩心的事，可以慢慢說，我會聽。',
    '希望你今天有好好照顧自己。',
    '突然想知道，你最近最期待的是什麼？',
    '今天有沒有哪個瞬間，讓你忍不住笑了一下？',
    '我這邊暫時告一段落了，想看看你有沒有空。',
    '就算只是普通的一天，也想跟你打聲招呼。',
    '最近生活節奏是不是有點快？別忘了喘口氣。',
    '有件小事想跟你分享，等你有空再聽也可以。',
    '如果現在能選一件事讓自己開心，你會選什麼？',
    '今天先不打擾太久，只想確認你一切安好。',
    '希望接下來的日子，有更多讓你安心的時刻。'
  ];
  prefixes text[] := ARRAY[
    '我就直接說了：',
    '有點不好意思，不過',
    '只是順口問問，',
    '想了好一會兒，還是決定'
  ];
  suffixes text[] := ARRAY[
    '有空再回我就好。',
    '不用急著回答，我只是想關心你。',
    '如果你願意，晚點可以多聊一點。',
    '希望這能替你今天添一點好心情。'
  ];
  tones text[] := ARRAY['warm','shy','cool','sentimental'];
  i integer;
  t integer;
  v_template_key text;
  v_message_text text;
BEGIN
  FOR i IN 1..array_length(cores,1) LOOP
    FOR t IN 1..4 LOOP
      v_template_key := 'relationship_checkin_' || lpad(i::text,2,'0') || '_' || tones[t];
      v_message_text := CASE t
        WHEN 1 THEN cores[i] || ' ' || suffixes[t]
        WHEN 2 THEN prefixes[t] || cores[i]
        WHEN 3 THEN cores[i]
        ELSE prefixes[t] || cores[i] || ' ' || suffixes[t]
      END;
      INSERT INTO public.proactive_message_event_templates
        (event_key,template_key,message_text,tone_tags,affection_min,affection_max,active)
      VALUES
        ('relationship_checkin',v_template_key,v_message_text,ARRAY[tones[t]],-100,100,true)
      ON CONFLICT (event_key,template_key) DO UPDATE
      SET message_text=EXCLUDED.message_text,tone_tags=EXCLUDED.tone_tags,
          affection_min=EXCLUDED.affection_min,affection_max=EXCLUDED.affection_max,
          active=true,updated_at=clock_timestamp();
    END LOOP;
  END LOOP;
END;
$seed_relationship_checkin$;

COMMENT ON TABLE public.proactive_message_event_templates IS
  'Curated deterministic templates for calendar events and routine relationship check-ins. Template selection requires no LLM/provider call.';

COMMIT;
