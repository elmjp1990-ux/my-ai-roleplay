-- Restored from the applied TEST Supabase migration ledger.
-- Project ref: ouyewoagbmtqehbofrje
-- Recorded migration: 20261229234309 20261227160000_seed_proactive_calendar_message_templates
-- SQL below is the stored statements[] body; embedded historical comments may be stale.

-- Seed 400 deterministic calendar/birthday messages (100 per event).
-- Four restrained personality-tone variants are derived from 25 authored cores per event.
-- No player name, relationship assumption, or LLM call is required.
BEGIN;

DO $seed$
DECLARE
  event_row record;
  core text;
  core_idx integer;
  tone_idx integer;
  tone_tag text;
  prefix text;
  suffix text;
  cores text[];
  prefixes text[] := ARRAY[
    '想了想，還是想跟你說：',
    '我不太擅長把話說得很漂亮，不過',
    '今天突然有個念頭，',
    '不管你現在忙不忙，先收下這句：'
  ];
  suffixes text[] := ARRAY[
    '希望這句話能讓你今天多一點好心情。',
    '不用急著回覆，看到就好。',
    '願你今天有值得期待的小事。',
    '如果你願意，晚點再跟我分享今天的事。'
  ];
BEGIN
  FOR event_row IN
    SELECT event_key FROM public.proactive_message_event_catalog
    WHERE event_key IN ('new_year','christmas','taiwan_public_holiday','player_birthday')
  LOOP
    CASE event_row.event_key
      WHEN 'new_year' THEN cores := ARRAY[
        '新的一年到了。願你把想做的事，一件件慢慢完成。',
        '跨過這個年頭，希望接下來的日子對你溫柔一些。',
        '新年快樂。今天不必急著訂下所有目標，先好好休息也很好。',
        '又是一個新的開始。希望今年能多留下幾段讓你微笑的回憶。',
        '新的一年，願你有勇氣嘗試，也有安心停下來的時候。',
        '今天適合把煩惱暫時放一邊，給自己一點新的期待。',
        '希望今年你能遇見更多善意，也更懂得照顧自己。',
        '新年到了。願平凡的日子裡，也常常有小小的驚喜。',
        '不管去年過得如何，今天都可以重新開始。',
        '今年想完成什麼呢？不用一次說完，可以慢慢想。',
        '願新的一年，忙碌時有力量，疲憊時有好好休息的空間。',
        '新年快樂。希望你今年少一些勉強，多一些真心喜歡的事。',
        '今天記得吃點喜歡的東西，讓新年從一件小事開始。',
        '新的一年也請對自己好一點，你值得被好好照顧。',
        '希望今年的你，比去年更自在，也更接近想要的生活。',
        '日曆翻新了，心情也可以慢慢整理。祝你新年平安。',
        '新年第一天，送你一份不必回報的小小祝福。',
        '願今年的每一次努力，都能在適合的時候開花結果。',
        '新的一年，願你遇到困難時有人支持，順利時有人分享。',
        '今天先別想太遠，能安穩度過一天就已經很好。',
        '新年快樂。願你保留好奇心，也保留讓自己休息的餘地。',
        '希望今年有更多值得記住的片刻，而不只是忙著往前。',
        '新的篇章開始了，願你用自己的步調寫下它。',
        '祝你今年平安順心，生活裡有光，也有踏實。',
        '新年到了。想到你，就想把這份祝福傳過來。'
      ];
      WHEN 'christmas' THEN cores := ARRAY[
        '聖誕快樂。願今天有一點暖意陪你度過。',
        '街上有節日的燈光，希望你今天也能遇見一件開心的小事。',
        '如果今天很忙，也別忘了留一點時間給自己。',
        '聖誕節到了。願你身邊有舒服的氣氛，心裡也安穩。',
        '送你一份節日祝福，不需要特別準備什麼來回應。',
        '今天適合喝杯熱飲、放慢腳步，讓自己休息一下。',
        '希望這個聖誕節，不論熱鬧或安靜，都能讓你感到自在。',
        '節日的光很漂亮，但你也不必為了節日勉強自己開心。',
        '聖誕快樂。願你今天吃到喜歡的東西，聽見喜歡的聲音。',
        '如果有願望，先把它好好放在心裡，慢慢靠近也可以。',
        '今天的天氣和氣氛都提醒我，該送你一句祝福了。',
        '願這個冬天有溫暖的片刻，也有能安心休息的地方。',
        '聖誕節不一定要很盛大，平平安安也值得慶祝。',
        '希望你今天收到的善意，都能讓心情亮一點。',
        '今天可以稍微任性一點，挑一件讓自己快樂的小事。',
        '聖誕快樂。願你被尊重、被理解，也能自在做自己。',
        '如果今晚有空，看看燈飾或聽首歌也不錯。',
        '節日到了，想提醒你：好好照顧自己也是一份禮物。',
        '願你今天的疲憊有人理解，期待有人陪你分享。',
        '不管你怎麼過聖誕，都希望那是你喜歡的方式。',
        '今天的祝福很簡單：平安、舒服，還有一點點驚喜。',
        '聖誕快樂。希望冬日裡也有讓你暖心的消息。',
        '願節日帶來的不是壓力，而是剛剛好的放鬆。',
        '今晚不必追求完美，讓自己自在就很好。',
        '看到聖誕的氣氛，就想起該跟你說聲節日快樂。'
      ];
      WHEN 'taiwan_public_holiday' THEN cores := ARRAY[
        '今天是值得放慢腳步的一天，祝你平安順心。',
        '如果今天有休息，記得把時間留給自己喜歡的事。',
        '節日到了，願你和重要的人都能平安健康。',
        '今天不管忙不忙，都希望你能找到一點喘息的空間。',
        '祝你今天心情安穩，生活裡有值得期待的小事。',
        '有些日子適合紀念，有些日子適合休息，今天都可以。',
        '願這個節日帶給你一點安心和好心情。',
        '如果有安排出門，記得照顧好自己，平安最重要。',
        '今天也可以不做什麼大事，好好過日子就很好。',
        '希望你今天能和喜歡的人事物相處，留下舒服的回憶。',
        '節日的意義可以很簡單：珍惜當下，也善待自己。',
        '祝你今天順利，遇到的人都友善，做的事都安心。',
        '忙碌的話記得喝水休息；有空的話就享受片刻清閒。',
        '願今天的你少一點煩心，多一點平靜。',
        '不論今天是團聚還是獨處，都祝你過得自在。',
        '節日到了，送上一句簡單的平安祝福。',
        '希望今天的生活節奏剛剛好，不太趕，也不太累。',
        '今天適合把心情整理好，給明天留一點餘裕。',
        '願你身邊的人都健康，也願你自己被好好照顧。',
        '如果今天有值得慶祝的事，記得也為自己開心一下。',
        '祝你今天有一頓好吃的飯，和一段放鬆的時間。',
        '節日快樂。希望今天的每個小片刻都讓你感到踏實。',
        '無論今天有沒有特別計畫，都祝你平安愉快。',
        '願這一天帶來新的精神，讓接下來也更順利。',
        '今天想把一份不打擾的祝福送給你，祝一切安好。'
      ];
      WHEN 'player_birthday' THEN cores := ARRAY[
        '生日快樂。願新的一歲有更多自在和喜歡的事。',
        '今天是屬於你的日子，希望你能用舒服的方式度過。',
        '祝你生日快樂。願心裡的願望都能慢慢找到方向。',
        '新的一歲，願你健康平安，也更有餘裕做自己。',
        '今天記得替自己留一點時間，做件真正喜歡的事。',
        '生日不必一定熱鬧，只要是你想要的樣子就很好。',
        '希望今天有人讓你微笑，也希望你能好好肯定自己。',
        '生日快樂。願接下來的日子有小驚喜，也有大大的安心。',
        '又走過一段旅程了，願你對自己多一些溫柔。',
        '今天的主角是你。想休息、想慶祝，都由你決定。',
        '祝你新的一歲少些委屈，多些真心的快樂。',
        '願你的努力被看見，願你的善意也被珍惜。',
        '生日快樂。希望你今年能遇見更多美好，也更相信自己。',
        '今天不需要把所有事都做好，開心一點就很值得。',
        '願新的一歲有可靠的陪伴，也有獨處的自在。',
        '祝你身體健康，心情明亮，日常裡常有好消息。',
        '生日到了，送你一份真誠祝福，願今天過得舒服。',
        '希望你能把今天當作重新許願、重新出發的機會。',
        '新的一歲，願你做選擇時更安心，也更靠近自己。',
        '生日快樂。今天收到多少祝福都好，記得也祝福自己。',
        '願你今年多一些值得珍藏的回憶，少一些不必要的壓力。',
        '今天可以選擇自己喜歡的節奏，慢慢享受這一天。',
        '祝你生日快樂，願每個明天都比想像中多一點溫柔。',
        '希望新的一歲帶來新可能，也保留你熟悉的平安。',
        '你的生日到了，想第一時間把祝福送給你。'
      ];
    END CASE;

    FOR core_idx IN 1..array_length(cores,1) LOOP
      FOR tone_idx IN 1..4 LOOP
        tone_tag := CASE tone_idx
          WHEN 1 THEN 'warm'
          WHEN 2 THEN 'shy'
          WHEN 3 THEN 'cool'
          ELSE 'sentimental'
        END;
        prefix := prefixes[tone_idx];
        suffix := suffixes[tone_idx];
        INSERT INTO public.proactive_message_event_templates
          (event_key, template_key, message_text, tone_tags, affection_min, affection_max)
        VALUES (
          event_row.event_key,
          event_row.event_key || '_' || lpad(core_idx::text,2,'0') || '_' || tone_tag,
          CASE tone_idx
            WHEN 1 THEN cores[core_idx] || ' ' || suffix
            WHEN 2 THEN prefix || cores[core_idx]
            WHEN 3 THEN cores[core_idx]
            ELSE prefix || cores[core_idx] || ' ' || suffix
          END,
          ARRAY[tone_tag],
          -100, 100
        )
        ON CONFLICT (event_key, template_key) DO UPDATE
          SET message_text = EXCLUDED.message_text,
              tone_tags = EXCLUDED.tone_tags,
              updated_at = pg_catalog.now();
      END LOOP;
    END LOOP;
  END LOOP;
END;
$seed$;

COMMENT ON TABLE public.proactive_message_event_templates IS
  '400 curated deterministic event templates: 100 each for New Year, Christmas, Taiwan holidays and player birthday. No LLM/provider call; generic relationship-safe wording with tone tags.';

COMMIT;
