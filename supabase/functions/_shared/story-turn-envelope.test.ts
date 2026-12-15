import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { normalizeStoryDialogueSpeaker, parseStoryTurnEnvelope } from "./story-turn-envelope.ts";
import { filterStoryPhoneStatesToConfiguredPrompts } from "./story-phone-fields.ts";

const validSuggestions = [
  "*我稍微靠近桌邊，指尖輕敲杯沿*那你呢？你平常也會這麼晚才休息嗎？",
  "*我把手中的飲料推到你面前，語氣放輕*先喝一點吧，等你舒服些，我再陪你慢慢聊今天發生的事。",
  "*我停下腳步，回頭看向你，忍不住笑了*其實我還有件事想告訴你，只是一直在想該怎麼開口。",
];

Deno.test("latest author phone fields filter deleted, renamed, and repurposed state before AI context", () => {
  const filtered = filterStoryPhoneStatesToConfiguredPrompts([
    { field_index: 0, title: "💭 江辰遠目前的想法", body: "有效的舊狀態" },
    { field_index: 2, field_id: "field-outfit", title: "👔 江辰遠衣著/姿勢", body: "同一欄位改名後仍保留狀態" },
    { field_index: 3, title: "👗 Una衣著/姿勢", body: "玩家衣著" },
    { field_index: 4, title: "🗒️ 江辰遠代辦事項", body: "待辦" },
    { field_index: 5, title: "舊的第六欄", body: "超出欄位數" },
  ], [
    "💭 {CHAR}目前的想法 | 保留想法",
    "🆕 新增欄位 | 新欄位規則",
    "👔 {CHAR}穿著 | 修改後的衣著規則",
    "👗 {USER}衣著/姿勢 | 玩家衣著",
    "🗒️ {CHAR}代辦事項 | 待辦",
  ], "江辰遠", "Una", ["", "", "field-outfit", "", ""]);
  assertEquals(filtered, [
    { field_index: 0, title: "💭 江辰遠目前的想法", body: "有效的舊狀態" },
    { field_index: 2, field_id: "field-outfit", title: "👔 江辰遠穿著", body: "同一欄位改名後仍保留狀態" },
    { field_index: 3, title: "👗 Una衣著/姿勢", body: "玩家衣著" },
    { field_index: 4, title: "🗒️ 江辰遠代辦事項", body: "待辦" },
  ]);
});

Deno.test("parses a valid reply and bounded side effects", () => {
  assertEquals(parseStoryTurnEnvelope(JSON.stringify({
    reply: "*他微微一笑*你好。",
    affinity_delta: 2,
    affinity_reason: "角色感受到玩家的信任。",
    phone_events: [{ event_type: "message", title: "晚安", body: "今天聊得很開心。" }],
    suggested_replies: validSuggestions,
    story_world_state: { story_time: "2026-11-10T21:30:00+08:00", story_location: "江辰遠的公寓・客廳" },
  })), {
    reply: "*他微微一笑*你好。",
    affinity_delta: 2,
    affinity_reason: "角色感受到玩家的信任。",
    phone_events: [{ event_type: "message", title: "晚安", body: "今天聊得很開心。" }],
    suggested_replies: validSuggestions,
    suggested_replies_source: "current",
    output_contract_valid: true,
    story_world_state: { story_time: "2026-11-10T21:30:00+08:00", story_location: "江辰遠的公寓・客廳" },
  });
});

Deno.test("does not treat a JSON control object without reply as character dialogue", () => {
  const parsed = parseStoryTurnEnvelope('{ "type": "json_object" }');
  assertEquals(parsed.reply, "");
  assertEquals(parsed.affinity_delta, 0);
  assertEquals(parsed.phone_events, []);
  assertEquals(parsed.story_world_state, null);
});

Deno.test("recovers a complete main reply when trailing JSON metadata is truncated", () => {
  const parsed = parseStoryTurnEnvelope(
    '{"reply":"*他微微一笑*江辰遠：我已經確認好了，接下來陪妳一起過去。","phone_events":[',
    { characterName: "江辰遠", previousSuggestedReplies: validSuggestions },
  );
  assertEquals(parsed.reply.includes("我已經確認好了"), true);
  assertEquals(parsed.suggested_replies, validSuggestions);
  assertEquals(parsed.output_contract_valid, false);

  const malformed = parseStoryTurnEnvelope(
    '{"reply":"*他點點頭*江辰遠：我會陪妳一起確認。","phone_events":[,]}',
    { characterName: "江辰遠" },
  );
  assertEquals(malformed.reply.includes("我會陪妳一起確認"), true);
  assertEquals(malformed.output_contract_valid, false);
});

Deno.test("legacy plain text reuses the previous AI suggestions and never invents narration templates", () => {
  const parsed = parseStoryTurnEnvelope("自然的角色回覆", { previousSuggestedReplies: validSuggestions });
  assertEquals(parsed.reply, "自然的角色回覆");
  assertEquals(parsed.suggested_replies, validSuggestions);
  assertEquals(parsed.suggested_replies_source, "previous");
  assertEquals(parsed.output_contract_valid, false);
  const firstTurn = parseStoryTurnEnvelope("第一回合自然回覆");
  assertEquals(firstTurn.suggested_replies, []);
  assertEquals(firstTurn.suggested_replies_source, "missing");
});

Deno.test("plain-text output preserves configured phone snapshots and marks the output contract invalid", () => {
  const parsed = parseStoryTurnEnvelope("江辰遠：我先把車停好，妳等我一下。", {
    configuredPrompts: ["💭 {CHAR}目前的想法|想法", "🗒️ {CHAR}待辦事項|待辦"],
    configuredFieldIds: ["field-thought", "field-todo"],
    characterName: "江辰遠",
    currentPhoneStates: [
      { field_index: 0, field_id: "field-thought", title: "💭 江辰遠目前的想法", body: "他正在留意路況。" },
      { field_index: 1, field_id: "field-todo", title: "🗒️ 江辰遠待辦事項", body: "確認工地材料到貨。" },
    ],
  });
  assertEquals(parsed.output_contract_valid, false);
  assertEquals(parsed.phone_events.map((event) => event.body), ["他正在留意路況。", "確認工地材料到貨。"]);
  assertEquals(parsed.phone_events.map((event) => event.field_id), ["field-thought", "field-todo"]);
});

Deno.test("Story suggestions preserve every non-empty current slot and backfill only empty slots", () => {
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "江辰遠：明天我會先去工地確認進度，下午再陪妳去挑選家具。",
    suggested_replies: ["", "只有部分建議", ""],
  }), { previousSuggestedReplies: validSuggestions });
  assertEquals(parsed.suggested_replies, [validSuggestions[0], "只有部分建議", validSuggestions[2]]);
  assertEquals(parsed.suggested_replies_source, "mixed");
});

Deno.test("recovers fresh Story suggestions from prose-wrapped JSON", () => {
  const parsed = parseStoryTurnEnvelope('以下是本輪結果：\n```json\n{"reply":"角色回覆","suggested_replies":["我想先陪你去工地看看，也想知道你預計什麼時候出發，可以一起安排嗎？","你剛才提到下午要挑家具，我想先聽聽你比較在意款式還是實用性？","等你確認完工地進度後，我們再一起討論後續安排，你覺得這樣好嗎？"]}\n```');
  assertEquals(parsed.reply, "角色回覆");
  assertEquals(parsed.suggested_replies, ["我想先陪你去工地看看，也想知道你預計什麼時候出發，可以一起安排嗎？", "你剛才提到下午要挑家具，我想先聽聽你比較在意款式還是實用性？", "等你確認完工地進度後，我們再一起討論後續安排，你覺得這樣好嗎？"]);
});

Deno.test("out-of-range affinity is neutralized and invalid phone events are dropped", () => {
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "回覆",
    affinity_delta: 99,
    affinity_reason: "理由",
    phone_events: [
      { event_type: "message", title: "有效", body: "內容" },
      { event_type: "external_webhook", title: "不允許", body: "不允許" },
      { event_type: "social_post", title: "", body: "缺少標題" },
    ],
  }));
  assertEquals(parsed.affinity_delta, 0);
  assertEquals(parsed.phone_events, [{ event_type: "message", title: "有效", body: "內容" }]);
});

Deno.test("Story Phone accepts up to eight configured status fields and text is bounded", () => {
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "回覆",
    affinity_delta: -3,
    affinity_reason: "x".repeat(400),
    phone_events: Array.from({ length: 8 }, (_, index) => ({
      event_type: "notification",
      title: "事件" + index,
      body: "內文",
    })),
  }));
  assertEquals(parsed.affinity_delta, -3);
  assertEquals(parsed.affinity_reason.length, 280);
  assertEquals(parsed.phone_events.length, 8);
  assertEquals(parsed.phone_events.every((event) => event.event_type === "notification"), true);
});

Deno.test("Story suggestion contract accepts exactly three fresh suggestions or reuses the previous AI set", () => {
  const fresh = parseStoryTurnEnvelope(JSON.stringify({ reply: "回覆", suggested_replies: validSuggestions }));
  assertEquals(fresh.suggested_replies, validSuggestions);
  assertEquals(fresh.suggested_replies_source, "current");

  const previous = parseStoryTurnEnvelope(JSON.stringify({ reply: "回覆", suggested_replies: ["第一則", "", null] }), {
    previousSuggestedReplies: validSuggestions,
  });
  assertEquals(previous.suggested_replies, ["第一則", validSuggestions[1], validSuggestions[2]]);
  assertEquals(previous.suggested_replies_source, "mixed");

  const missing = parseStoryTurnEnvelope(JSON.stringify({ reply: "回覆" }));
  assertEquals(missing.suggested_replies, []);
  assertEquals(missing.suggested_replies_source, "missing");
});

Deno.test("configured phone fields are returned in exact order with safe empty-state fallbacks", () => {
  const prompts = [
    "{CHAR}最近收到{USER}的訊息|只記錄真正收到的手機訊息",
    "角色衣著／姿勢|延續已知狀態",
    "玩家衣著／姿勢|只根據明確描述",
    "待辦事項|只列出尚未完成事項",
    "手機通知|依生活情境生成",
  ];
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "回覆",
    phone_events: [
      { event_type: "notification", title: "最近收到的訊息", body: "江大哥，今天工地順不順利？" },
      { event_type: "notification", title: "角色衣著", body: "休閒襯衫挽至前臂。\n坐姿自然。" },
    ],
  }), { configuredPrompts: prompts, currentUserMessage: "今天工地順利嗎？", playerName: "Una", characterName: "江辰遠" });

  assertEquals(parsed.phone_events, [
    { event_type: "notification", title: "江辰遠最近收到Una的訊息", body: "目前沒有新的手機訊息" },
    { event_type: "notification", title: "角色衣著／姿勢", body: "目前沒有足夠資訊" },
    { event_type: "notification", title: "玩家衣著／姿勢", body: "目前沒有足夠資訊" },
    { event_type: "notification", title: "待辦事項", body: "目前沒有待辦事項" },
    { event_type: "notification", title: "手機通知", body: "目前沒有足夠資訊" },
  ]);
});

Deno.test("explicit field_index is authoritative when generated title wording differs from the configured label", () => {
  const prompts = [
    "💭 {CHAR}目前的想法|角色當下想法",
    "📨 最近收到的訊息|最近訊息",
    "👔 {CHAR}衣著/姿勢|角色衣著",
    "👗 {USER}衣著/姿勢|玩家衣著",
    "🗒️ {CHAR}代辦事項|待辦事項",
  ];
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "兩人坐上車，準備前往溫泉區。",
    phone_events: [
      { field_index: 0, event_type: "notification", title: "江辰遠的內心想法", body: "看她開心的樣子就值得了。" },
      { field_index: 1, event_type: "notification", title: "手機訊息", body: "目前沒有新的手機訊息" },
      { field_index: 2, event_type: "notification", title: "江辰遠穿著", body: "淺灰色亞麻襯衫，單手扶方向盤。" },
      { field_index: 3, event_type: "notification", title: "玩家穿著", body: "粉色針織外套搭配杏色長裙。" },
      { field_index: 4, event_type: "notification", title: "江辰遠待辦", body: "載妳去溫泉區、勘查工地、傍晚接妳回家。" },
    ],
  }), { configuredPrompts: prompts, playerName: "Una Kao", characterName: "江辰遠" });

  assertEquals(parsed.phone_events.map((event) => event.body), [
    "看她開心的樣子就值得了。",
    "目前沒有新的手機訊息",
    "淺灰色亞麻襯衫，單手扶方向盤。",
    "粉色針織外套搭配杏色長裙。",
    "載妳去溫泉區、勘查工地、傍晚接妳回家。",
  ]);
  assertEquals(parsed.phone_events.map((event) => event.title), [
    "💭 江辰遠目前的想法",
    "📨 最近收到的訊息",
    "👔 江辰遠衣著/姿勢",
    "👗 Una Kao衣著/姿勢",
    "🗒️ 江辰遠代辦事項",
  ]);
});

Deno.test("player outfit state comes from explicit current-message evidence even when the model omits phone_events", () => {
  const prompts = [
    "💭 {CHAR}目前的想法|想法",
    "📨 最近收到的訊息|訊息",
    "👔 {CHAR}衣著/姿勢|角色衣著",
    "👗 {USER}衣著/姿勢|玩家衣著",
    "🗒️ {CHAR}代辦事項|待辦",
  ];
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "江辰遠看見妳的打扮，稱讚這身很好看。",
  }), {
    configuredPrompts: prompts,
    currentUserMessage: "*隔天一早，我帶著泳衣、毛巾；穿著粉色針織外套搭配杏色長裙，走出門去隔壁敲了敲江大哥的家門*",
    playerName: "Una Kao",
    characterName: "江辰遠",
    currentPhoneStates: [
      { field_index: 0, title: "💭 江辰遠目前的想法", body: "他正在準備早餐。" },
      { field_index: 1, title: "📨 最近收到的訊息", body: "目前沒有新的手機訊息" },
      { field_index: 2, title: "👔 江辰遠衣著/姿勢", body: "淺灰色亞麻襯衫。" },
      { field_index: 3, title: "👗 Una Kao衣著/姿勢", body: "目前沒有足夠資訊" },
      { field_index: 4, title: "🗒️ 江辰遠代辦事項", body: "確認工地工具。" },
    ],
  });
  assertEquals(parsed.phone_events.map((event) => event.body), [
    "他正在準備早餐。",
    "目前沒有新的手機訊息",
    "淺灰色亞麻襯衫。",
    "Una Kao目前穿著粉色針織外套搭配杏色長裙",
    "確認工地工具。",
  ]);
});

Deno.test("player appearance evidence follows the author's custom field position, not a hard-coded slot", () => {
  const prompts = [
    "自訂想法|角色當下想法",
    "工作安排|工作待辦",
    "重要約定|雙方約定",
    "今日穿搭|記錄玩家衣著與姿勢",
    "最新訊息|最近收到的手機訊息",
    "物品清單|玩家隨身物品",
    "角色狀態|角色目前狀態",
  ];
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "角色注意到妳今天的穿著。",
  }), {
    configuredPrompts: prompts,
    currentUserMessage: "*我穿著白色襯衫和深藍色長裙，走進客廳*",
    playerName: "Una",
    characterName: "江辰遠",
  });
  assertEquals(parsed.phone_events.length, 7);
  assertEquals(parsed.phone_events[3].title, "今日穿搭");
  assertEquals(parsed.phone_events[3].body, "Una目前穿著白色襯衫和深藍色長裙");
});

Deno.test("configured phone fields preserve snapshot versus genuine event classification", () => {
  const prompts = ["目前衣著與姿勢|只在劇情有變化時更新", "最近收到的訊息|只記錄本回合新收到的訊息"];
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "回覆",
    phone_events: [
      { event_type: "notification", title: "衣著", body: "深色襯衫，袖口捲起。" },
      { event_type: "notification", title: "最近收到的訊息", body: "客戶確認明早十點丈量。" },
    ],
  }), { configuredPrompts: prompts, currentUserMessage: "我今天穿什麼？" });
  assertEquals(parsed.phone_events, [
    { event_type: "notification", title: "目前衣著與姿勢", body: "目前沒有足夠資訊" },
    { event_type: "notification", title: "最近收到的訊息", body: "客戶確認明早十點丈量。" },
  ]);
});

Deno.test("unconfigured phone mode also blocks invented player-origin messages", () => {
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "回覆",
    phone_events: [
      { event_type: "message", title: "最近收到的訊息", body: "江大哥，今天工地順不順利？" },
      { event_type: "notification", title: "最近收到的訊息", body: "林小姐：想確認明天丈量的時間。" },
    ],
  }), { currentUserMessage: "今天工地順利嗎？", playerName: "Una" });
  assertEquals(parsed.phone_events, [
    { event_type: "notification", title: "最近收到的訊息", body: "林小姐：想確認明天丈量的時間。" },
  ]);
});

Deno.test("NPC work messages are allowed, but player SMS requires an explicit phone-send action", () => {
  const prompts = ["最近收到的訊息|最近的手機訊息"];
  const npcMessage = JSON.stringify({
    reply: "回覆",
    phone_events: [{ event_type: "notification", title: "最近收到的訊息", body: "林小姐：想確認明天現場丈量的時間。" }],
  });
  assertEquals(
    parseStoryTurnEnvelope(npcMessage, {
      configuredPrompts: prompts,
      currentUserMessage: "今天工地順利嗎？",
      playerName: "Una",
    }).phone_events,
    [{ event_type: "notification", title: "最近收到的訊息", body: "林小姐：想確認明天現場丈量的時間。" }],
  );

  const playerMessage = JSON.stringify({
    reply: "回覆",
    phone_events: [{ event_type: "message", title: "Una的簡訊", body: "江大哥，今天工地順不順利？" }],
  });
  assertEquals(
    parseStoryTurnEnvelope(playerMessage, {
      configuredPrompts: prompts,
      currentUserMessage: "我拿起手機傳 LINE 給江辰遠，問他今天工地順不順利。",
      playerName: "Una",
    }).phone_events,
    [{ event_type: "notification", title: "最近收到的訊息", body: "江大哥，今天工地順不順利？" }],
  );
});


Deno.test("story world state follows contextual time jumps, preserves locations, and advances the clock when metadata is omitted", () => {
  const previous = {
    story_time: "2026-11-10T23:30:00+08:00",
    story_location: "江辰遠的公寓・臥室",
  };
  const advanced = parseStoryTurnEnvelope(JSON.stringify({
    reply: "隔天清晨。",
    story_world_state: {
      story_time: "2026-11-11T07:10:00+08:00",
      story_location: "江辰遠的公寓・臥室",
    },
  }), { currentStoryWorldState: previous, currentUserMessage: "我睡了一覺，隔天清晨醒來。" });
  assertEquals(advanced.story_world_state, {
    story_time: "2026-11-11T07:10:00+08:00",
    story_location: "江辰遠的公寓・臥室",
  });

  const moved = parseStoryTurnEnvelope(JSON.stringify({
    reply: "兩人來到咖啡廳。",
    story_world_state: {
      story_time: "2026-11-11T09:20:00+08:00",
      story_location: "街角咖啡廳",
    },
  }), { currentStoryWorldState: previous });
  assertEquals(moved.story_world_state?.story_location, "街角咖啡廳");

  const omitted = parseStoryTurnEnvelope(JSON.stringify({ reply: "繼續聊天。" }), {
    currentStoryWorldState: previous,
  });
  assertEquals(omitted.story_world_state, {
    story_time: "2026-11-10T23:35:00+08:00",
    story_location: "江辰遠的公寓・臥室",
  });
});

Deno.test("author-configured Story Phone fields map by explicit index and reject only invalid fields", () => {
  const prompts = [
    "💭 {CHAR}目前的想法|想法",
    "📨 最近收到的訊息|最新手機訊息",
    "👔 {CHAR}衣著/姿勢|角色衣著",
    "👗 {USER}衣著/姿勢|玩家衣著",
    "🗒️ {CHAR}代辦事項|待辦",
  ];
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "正常回覆",
    phone_events: [
      { field_index: 2, event_type: "message", title: "👔 江辰遠衣著/姿勢", body: "C 的新內容" },
      { field_index: 0, event_type: "notification", title: "💭 江辰遠目前的想法", body: "A 的新內容" },
      { field_index: 1, event_type: "message", title: "📨最近收到的訊息", body: "B 的新內容" },
    ],
  }), { configuredPrompts: prompts, characterName: "江辰遠", playerName: "玩家" });
  assertEquals(parsed.phone_events.length, 5);
  assertEquals(parsed.phone_events.map((event) => event.event_type), ["notification", "notification", "notification", "notification", "notification"]);
  assertEquals(parsed.phone_events[0].body, "A 的新內容");
  assertEquals(parsed.phone_events[1].body, "B 的新內容");
  assertEquals(parsed.phone_events[2].body, "C 的新內容");
  assertEquals(parsed.phone_events[3].body, "目前沒有足夠資訊");
  assertEquals(parsed.phone_events[4].body, "目前沒有待辦事項");

  const partial = parseStoryTurnEnvelope(JSON.stringify({
    reply: "主要回覆仍然成功",
    phone_events: [
      { field_index: 2, event_type: "notification", title: "👔 江辰遠衣著/姿勢", body: "C 正常更新" },
      { field_index: 0, event_type: "notification", title: "💭 江辰遠目前的想法", body: "A 正常更新" },
      { field_index: 1, event_type: "notification", title: "錯誤欄位標題", body: "不應寫入欄位 B" },
    ],
  }), {
    configuredPrompts: prompts,
    characterName: "江辰遠",
    currentPhoneStates: [{ field_index: 1, title: "📨最近收到的訊息", body: "B 的上次有效內容" }],
  });
  assertEquals(partial.reply, "江辰遠：主要回覆仍然成功");
  assertEquals(partial.phone_events.length, 5);
  assertEquals(partial.phone_events[1].body, "不應寫入欄位 B"); // Explicit field_index is authoritative; the configured label is applied on save.
});


Deno.test("generic Story Phone placeholders never overwrite prior meaningful field snapshots", () => {
  const prompts = [
    "💭 {CHAR}目前的想法|角色目前的想法",
    "📨 最近收到的訊息|最新手機訊息",
    "👔 {CHAR}衣著/姿勢|角色衣著",
    "👗 {USER}衣著/姿勢|玩家衣著",
    "🗒️ {CHAR}代辦事項|待辦",
  ];
  const previous = [
    { field_index: 0, title: "💭江辰遠目前的想法", body: "他想著今天要陪Una去泡溫泉。" },
    { field_index: 1, title: "📨最近收到的訊息", body: "工頭傳來明早八點集合的訊息。" },
    { field_index: 2, title: "👔江辰遠衣著/姿勢", body: "淺灰色亞麻襯衫、深色休閒褲，正在車內開車。" },
    { field_index: 3, title: "👗Una Kao衣著/姿勢", body: "Una Kao目前穿著粉色針織外套搭配杏色長裙" },
    { field_index: 4, title: "🗒️ 江辰遠代辦事項", body: "1. 帶Una去泡溫泉；2. 確認工地勘查時間。" },
  ];
  const raw = JSON.stringify({
    reply: "正常回覆",
    phone_events: [
      { field_index: 0, event_type: "notification", title: "💭江辰遠目前的想法", body: "目前沒有足夠資訊" },
      { field_index: 1, event_type: "notification", title: "📨最近收到的訊息", body: "目前沒有新的手機訊息" },
      { field_index: 2, event_type: "notification", title: "👔江辰遠衣著/姿勢", body: "目前沒有足夠資訊" },
      { field_index: 3, event_type: "notification", title: "👗Una Kao衣著/姿勢", body: "目前沒有足夠資訊" },
      { field_index: 4, event_type: "notification", title: "🗒️ 江辰遠代辦事項", body: "目前沒有待辦事項" },
    ],
  });
  const parsed = parseStoryTurnEnvelope(raw, {
    configuredPrompts: prompts,
    characterName: "江辰遠",
    playerName: "Una Kao",
    currentPhoneStates: previous,
  });
  assertEquals(parsed.phone_events.map((event) => event.body), previous.map((state) => state.body));
});

Deno.test("relationship milestone candidates require both verbatim party confirmations", () => {
  const accepted = parseStoryTurnEnvelope(JSON.stringify({
    reply: "我也想和你正式交往。",
    relationship_event: {
      event_type: "confession_accepted",
      player_confirmation: "我願意和你交往。",
      character_confirmation: "我想和你正式交往。",
    },
  }));
  assertEquals(accepted.relationship_event, {
    event_type: "confession_accepted",
    player_confirmation: "我願意和你交往。",
    character_confirmation: "我想和你正式交往。",
  });

  const oneSided = parseStoryTurnEnvelope(JSON.stringify({
    reply: "我想和你交往。",
    relationship_event: {
      event_type: "confession_accepted",
      player_confirmation: "",
      character_confirmation: "我想和你交往。",
    },
  }));
  assertEquals(oneSided.relationship_event, undefined);

  const unknownEvent = parseStoryTurnEnvelope(JSON.stringify({
    reply: "回覆",
    relationship_event: {
      event_type: "affinity_threshold_reached",
      player_confirmation: "我們在一起。",
      character_confirmation: "我也願意。",
    },
  }));
  assertEquals(unknownEvent.relationship_event, undefined);
});


Deno.test("initial relationship context requires a supported status and verbatim source evidence", () => {
  const initialized = parseStoryTurnEnvelope(JSON.stringify({
    reply: "我記得我們已經結婚三年了。",
    relationship_initialization: {
      relationship_status: "married",
      evidence: "玩家人設：我是江辰遠的妻子，已經結婚三年。",
    },
  }));
  assertEquals(initialized.relationship_initialization, {
    relationship_status: "married",
    evidence: "玩家人設：我是江辰遠的妻子，已經結婚三年。",
  });

  const tooShort = parseStoryTurnEnvelope(JSON.stringify({
    reply: "你好。",
    relationship_initialization: { relationship_status: "married", evidence: "妻子" },
  }));
  assertEquals(tooShort.relationship_initialization, undefined);

  const unsupported = parseStoryTurnEnvelope(JSON.stringify({
    reply: "你好。",
    relationship_initialization: { relationship_status: "complicated", evidence: "我們已經結婚三年" },
  }));
  assertEquals(unsupported.relationship_initialization, undefined);
});

Deno.test("normalizes only fresh unlabelled Story dialogue to the active character", () => {
  const reply = [
    "*他抬眼看向妳。*",
    "你哥：我先去休息了。",
    "*我哥擺了擺手，然後說*",
    "我就不了，我太累了先去洗洗睡了。",
    "*他回頭看向妳。*",
    "好了，應該能再戰一陣子了。",
  ].join("\n");
  assertEquals(normalizeStoryDialogueSpeaker(reply, "江辰遠"), [
    "*他抬眼看向妳。*",
    "你哥：我先去休息了。",
    "*我哥擺了擺手，然後說*",
    "你哥：我就不了，我太累了先去洗洗睡了。",
    "*他回頭看向妳。*",
    "江辰遠：好了，應該能再戰一陣子了。",
  ].join("\n"));
});

Deno.test("Story envelope prefixes fresh dialogue but keeps explicit NPC names and narration intact", () => {
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "*他放下杯子。*\n你哥：我不吃了。\n那我陪妳吃。",
  }), { characterName: "江辰遠" });
  assertEquals(parsed.reply, "*他放下杯子。*\n你哥：我不吃了。\n江辰遠：那我陪妳吃。");
});

Deno.test("Story normalizer removes a redundant active-character prefix before an explicit NPC label", () => {
  assertEquals(
    normalizeStoryDialogueSpeaker("江辰遠：我哥：我先走了。", "江辰遠"),
    "我哥：我先走了。",
  );
  assertEquals(
    normalizeStoryDialogueSpeaker("江辰遠：哥哥：我晚點回來。", "江辰遠"),
    "哥哥：我晚點回來。",
  );
  assertEquals(
    normalizeStoryDialogueSpeaker("江辰遠：我哥今天不在。", "江辰遠"),
    "江辰遠：我哥今天不在。",
    "Ordinary dialogue mentioning an NPC must keep the active speaker",
  );
});


Deno.test("stable phone field ids preserve state and accept renamed current-turn fields", () => {
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "角色自然接續劇情。",
    phone_events: [{ field_id: "field-outfit", field_index: 1, event_type: "notification", title: "全新欄位名稱", body: "白襯衫與長裙" }],
  }), {
    configuredPrompts: ["工作|待辦", "今日造型|依場景更新"],
    configuredFieldIds: ["field-work", "field-outfit"],
    currentPhoneStates: [{ field_index: 1, field_id: "field-outfit", title: "舊衣著標題", body: "深色襯衫" }],
  });
  assertEquals(parsed.phone_events[1].title, "今日造型");
  assertEquals(parsed.phone_events[1].body, "白襯衫與長裙");
  assertEquals(parsed.phone_events[1].field_id, "field-outfit");
});


Deno.test("stale single-chat model field ids and prior snapshots never fall back to index or title", () => {
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: "本回合角色回覆",
    phone_events: [{
      field_id: "deleted-field-id",
      field_index: 0,
      event_type: "notification",
      title: "今日穿搭",
      body: "舊欄位模型狀態不可寫入新欄位",
    }],
  }), {
    configuredPrompts: ["今日穿搭|新欄位規則"],
    configuredFieldIds: ["replacement-field-id"],
    characterName: "夜辰",
    currentPhoneStates: [{
      field_index: 0,
      field_id: "deleted-field-id",
      title: "今日穿搭",
      body: "舊欄位資料不可沿用",
    }],
  });
  assertEquals(parsed.phone_events, [{
    event_type: "notification",
    title: "今日穿搭",
    body: "目前沒有足夠資訊",
    field_id: "replacement-field-id",
  }]);
});

Deno.test("legacy synthetic field ids still allow canonical title migration fallback", () => {
  const filtered = filterStoryPhoneStatesToConfiguredPrompts(
    [{ field_index: 0, field_id: "legacy-0", title: "今日穿搭", body: "既有舊狀態" }],
    ["今日穿搭|作者指示"],
    "夜辰",
    "玩家",
    ["legacy-0-abc123"],
  );
  assertEquals(filtered, [{
    field_index: 0,
    field_id: "legacy-0-abc123",
    title: "今日穿搭",
    body: "既有舊狀態",
  }]);
});


Deno.test("removes duplicated control-envelope metadata embedded inside Story reply", () => {
  const story = "*他放下文件，抬眼看向妳。*\n封以恆：午休多休息半小時。";
  const parsed = parseStoryTurnEnvelope(JSON.stringify({
    reply: story + ',\n  "relationship_event": null,\n  "affinity_delta": 1,\n  "phone_events": [{"title":"公司通知","body":"會議資料已上傳"}],\n  "suggested_replies": []',
    affinity_delta: 1,
    phone_events: [{ event_type: "notification", title: "公司通知", body: "會議資料已上傳" }],
    suggested_replies: validSuggestions,
  }), { characterName: "封以恆" });
  assertEquals(parsed.reply, story);
  assertEquals(parsed.phone_events.length, 1);
  assertEquals(parsed.output_contract_valid, false);
  assertEquals(parsed.reply_embedded_metadata_removed, true);
});

Deno.test("removes escaped duplicate control metadata without truncating natural dialogue", () => {
  const story = "*他看著妳，語氣平穩。*\n封以恆：先把報表放在桌上。";
  const escapedQuote = String.fromCharCode(92) + String.fromCharCode(34);
  const contaminated = story + ",\n  " + escapedQuote + "phone_events" + escapedQuote + ": []";
  const parsed = parseStoryTurnEnvelope(JSON.stringify({ reply: contaminated }), { characterName: "封以恆" });
  assertEquals(parsed.reply, story);
  assertEquals(parsed.reply_embedded_metadata_removed, true);
});
