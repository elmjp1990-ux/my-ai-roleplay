import { assertEquals } from "jsr:@std/assert";
import { filterGroupPhoneNotificationsToConfiguredFields, parseGroupSuggestedReplies, parseGroupSuggestedRepliesDetailed, parseGroupTurnEnvelope, parseGroupTurnEnvelopeDetailed, serializeGroupPhoneUpdatesForRpc } from "./group-turn-envelope.ts";

const roster = [
  { id: "a", name: "夜辰", sceneId: "scene-1", sceneName: "客廳", phoneSettings: { noticePrompts: ["👔{CHAR}衣著/姿勢 | 角色目前狀態"] }, phoneNotifications: [{ title: "舊訊息", body: "保留既有狀態" }] },
  { id: "b", name: "黎音", sceneId: "scene-2", sceneName: "公司", phoneSettings: { noticePrompts: ["💼公司訊息 | 公司通知"] }, phoneNotifications: [] },
];

Deno.test("parses every member phone field even when only one character speaks", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "*抬眼*妳回來了。*他將桌上的文件收好，替妳留出座位。*今天的事我已經安排好了，我們可以慢慢談。" }],
    phone_updates: [
      { character_id: "a", notifications: [{ field_index: 0, title: "model title ignored", body: "目前穿著深色襯衫，站在客廳窗邊。" }] },
      { character_id: "b", notifications: [{ field_index: 0, title: "model title ignored", body: "下午會議改到三點，助理已更新行程。" }] },
    ],
    story_world_state: { story_time: "2026-11-16 19:30", story_location: "蘇清雅的辦公室" },
  }), roster, "Una Kao").envelope;
  assertEquals(result?.speeches.length, 1);
  assertEquals(result?.phoneUpdates, [
    { characterId: "a", notifications: [{ title: "👔夜辰衣著/姿勢", body: "目前穿著深色襯衫，站在客廳窗邊。" }] },
    { characterId: "b", notifications: [{ title: "💼公司訊息", body: "下午會議改到三點，助理已更新行程。" }] },
  ]);
  assertEquals(result?.storyWorldState, { storyTime: "2026-11-16 19:30", storyLocation: "蘇清雅的辦公室" });
  assertEquals(serializeGroupPhoneUpdatesForRpc(result!.phoneUpdates), [
    { character_id: "a", notifications: [{ title: "👔夜辰衣著/姿勢", body: "目前穿著深色襯衫，站在客廳窗邊。", field_index: 0 }] },
    { character_id: "b", notifications: [{ title: "💼公司訊息", body: "下午會議改到三點，助理已更新行程。", field_index: 0 }] },
  ]);
});

Deno.test("omitted phone updates preserve prior states and never invalidate valid character speech", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.speeches[0].content, "夜辰：有效角色發言");
  assertEquals(result.envelope?.phoneUpdates, [
    { characterId: "a", notifications: [{ title: "👔夜辰衣著/姿勢", body: "目前沒有足夠資訊" }] },
    { characterId: "b", notifications: [{ title: "💼公司訊息", body: "目前沒有足夠資訊" }] },
  ]);
});

Deno.test("partial phone updates are merged with prior state instead of rejecting the turn", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [{ character_id: "b", notifications: [{ field_index: 0, title: "工作", body: "會議延後" }] }],
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.speeches[0].content, "夜辰：有效角色發言");
  assertEquals(result.envelope?.phoneUpdates, [
    { characterId: "a", notifications: [{ title: "👔夜辰衣著/姿勢", body: "目前沒有足夠資訊" }] },
    { characterId: "b", notifications: [{ title: "💼公司訊息", body: "會議延後" }] },
  ]);
});

Deno.test("accepts omitted model titles for configured fields and rejects missing bodies", () => {
  const mismatch = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [
      { character_id: "a", notifications: [] },
      { character_id: "b", notifications: [{ title: "公司訊息", body: "正常" }] },
    ],
  }), roster);
  assertEquals(mismatch.errorCode, null);
  assertEquals(mismatch.envelope?.speeches[0].content, "夜辰：有效角色發言");
  assertEquals(mismatch.envelope?.phoneUpdates[0].notifications[0].body, "目前沒有足夠資訊");

  const missingModelTitle = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [
      { character_id: "a", notifications: [{ title: "", body: "目前穿著深色西裝，站在辦公室。" }] },
      { character_id: "b", notifications: [{ title: "", body: "會議已延後。" }] },
    ],
  }), roster);
  assertEquals(missingModelTitle.errorCode, null);
  assertEquals(missingModelTitle.envelope?.phoneUpdates, [
    { characterId: "a", notifications: [{ title: "👔夜辰衣著/姿勢", body: "目前穿著深色西裝，站在辦公室。" }] },
    { characterId: "b", notifications: [{ title: "💼公司訊息", body: "會議已延後。" }] },
  ]);

  const missingBody = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [
      { character_id: "a", notifications: [{ title: "欄位", body: "" }] },
      { character_id: "b", notifications: [{ title: "公司訊息", body: "" }] },
    ],
  }), roster);
  assertEquals(missingBody.errorCode, null);
  assertEquals(missingBody.envelope?.phoneUpdates, [
    { characterId: "a", notifications: [{ title: "👔夜辰衣著/姿勢", body: "目前沒有足夠資訊" }] },
    { characterId: "b", notifications: [{ title: "💼公司訊息", body: "目前沒有足夠資訊" }] },
  ]);

  const overlongDuplicateTitle = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [
      { character_id: "a", notifications: [{ field_index: 0, title: "模型重複輸出的標題".repeat(20), body: "狀態正常" }] },
      { character_id: "b", notifications: [{ title: "", body: "公司行程正常" }] },
    ],
  }), roster);
  assertEquals(overlongDuplicateTitle.errorCode, null);
  assertEquals(overlongDuplicateTitle.envelope?.phoneUpdates[0].notifications[0].title, "👔夜辰衣著/姿勢");
  assertEquals(overlongDuplicateTitle.envelope?.phoneUpdates[0].notifications[0].body, "狀態正常");

  const overlongBody = "狀態".repeat(300);
  const truncatedBody = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [
      { character_id: "a", notifications: [{ title: "", body: overlongBody }] },
      { character_id: "b", notifications: [{ title: "", body: "公司行程正常" }] },
    ],
  }), roster);
  assertEquals(truncatedBody.errorCode, null);
  assertEquals(truncatedBody.envelope?.phoneUpdates[0].notifications[0].body.length, 500);
});

Deno.test("group uses the same default Story phone fields when no author prompts are configured", () => {
  const unconfigured = [{ id: "a", name: "夜辰", phoneNotifications: [{ title: "舊訊息", body: "不可錯配到預設欄位" }] }];
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "你好" }],
  }), unconfigured);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.phoneUpdates[0].notifications.map((item) => item.title), [
    "💭 夜辰目前的想法",
    "📨 最近收到的訊息",
    "👔 夜辰衣著/姿勢",
    "👗 玩家衣著/姿勢",
    "🗒️ 夜辰代辦事項",
  ]);
  assertEquals(result.envelope?.phoneUpdates[0].notifications[0].body, "目前沒有足夠資訊");
});

Deno.test("latest author field labels control group phone state and explicit field_index survives title changes", () => {
  const changed = {
    id: "a", name: "夜辰",
    phoneSettings: { noticePrompts: ["🧠{CHAR}內心狀態 | 新版指示"] },
    phoneNotifications: [
      { title: "👔夜辰衣著/姿勢", body: "舊欄位內容仍屬於同一欄位", field_index: 0 },
      { title: "已刪除欄位", body: "已刪除內容不可進入提示詞" },
    ],
  };
  assertEquals(filterGroupPhoneNotificationsToConfiguredFields(changed, "Una"), []);
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [{
      character_id: "a",
      notifications: [{ field_index: 0, title: "模型自訂顯示文字", body: "最新內心狀態" }],
    }],
  }), [changed], "Una");
  assertEquals(result.envelope?.phoneUpdates, [{
    characterId: "a",
    notifications: [{ title: "🧠夜辰內心狀態", body: "最新內心狀態" }],
  }]);
});

Deno.test("recovers plain-text model output as a character speech", () => {
  const result = parseGroupTurnEnvelopeDetailed(
    "*蘇清雅抬起眼，將手中的文件放到一旁。*我聽見了，你先坐下，我們慢慢談。",
    [
      { id: "a", name: "傅司辰" },
      { id: "b", name: "蘇清雅" },
      { id: "c", name: "顧言" },
    ],
  );
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.speeches, [{
    speakerId: "b",
    speakerName: "蘇清雅",
    content: "*蘇清雅抬起眼，將手中的文件放到一旁。*我聽見了，你先坐下，我們慢慢談。",
    sceneId: null,
    sceneName: "",
  }]);
});

Deno.test("rejects output with no recoverable character content and invalid roster identities", () => {
  assertEquals(parseGroupTurnEnvelope("{not-json}", roster), null);
  assertEquals(parseGroupTurnEnvelope("", roster), null);
  assertEquals(parseGroupTurnEnvelope("   ", roster), null);
});


Deno.test("group suggestion diagnostics distinguish current, reused and missing choices", () => {
  const previous = [
    "我想先陪你到工地看看實際進度，再確認下午是否還有時間挑家具。",
    "我先問清楚今天現場遇到什麼問題，確認後再決定要不要調整原本安排。",
    "我把手上的工作先處理完，晚一點再和你一起討論家具的款式與預算。",
  ];
  const fresh = [
    "我先確認你今天的行程，再決定要不要陪你一起去現場處理後續問題。",
    "我想知道你現在最擔心的是哪一部分，我們可以先把最急的事情處理好。",
    "等你把現場狀況說清楚，我再和你一起重新安排今天剩下的時間與細節。",
  ];
  assertEquals(parseGroupSuggestedRepliesDetailed(JSON.stringify({ suggested_replies: fresh }), previous).source, "current");
  assertEquals(parseGroupSuggestedRepliesDetailed(JSON.stringify({ suggested_replies: previous }), previous).source, "current");
  assertEquals(parseGroupSuggestedRepliesDetailed('{"speeches":[]}', previous).source, "previous");
  assertEquals(parseGroupSuggestedRepliesDetailed('{"speeches":[]}', []).source, "missing");
});

Deno.test("group suggestions preserve non-empty current slots and backfill only empty slots", () => {
  const previous = [
    "我想先陪你到工地看看實際進度，再確認下午是否還有時間挑家具。",
    "我先問清楚今天現場遇到什麼問題，確認後再決定要不要調整原本安排。",
    "我把手上的工作先處理完，晚一點再和你一起討論家具的款式與預算。",
  ];
  const fresh = "我想先確認你現在最在意的事情，再決定接下來要怎麼安排今天的時間。";
  const oneFresh = parseGroupSuggestedRepliesDetailed(JSON.stringify({
    suggested_replies: [fresh],
  }), previous);
  assertEquals(oneFresh.source, "mixed");
  assertEquals(oneFresh.suggestions, [fresh, previous[0], previous[1]]);

  const twoFresh = parseGroupSuggestedRepliesDetailed(JSON.stringify({
    suggested_replies: [fresh, previous[2], ""],
  }), previous);
  assertEquals(twoFresh.source, "mixed");
  assertEquals(twoFresh.suggestions, [fresh, previous[2], previous[2]]);

  const noPrior = parseGroupSuggestedRepliesDetailed(JSON.stringify({
    suggested_replies: [fresh],
  }), []);
  assertEquals(noPrior.source, "partial");
  assertEquals(noPrior.suggestions, [fresh]);

  const noModelSuggestions = parseGroupSuggestedRepliesDetailed('{"speeches":[]}', []);
  assertEquals(noModelSuggestions.source, "missing");
  assertEquals(noModelSuggestions.suggestions, []);
});

Deno.test("group suggestion parser accepts the same common field aliases as single chat", () => {
  assertEquals(parseGroupSuggestedReplies('{"suggestedReplies":["我想先陪你去工地看看，也想知道你預計什麼時候出發，可以一起安排嗎？","你剛才提到下午要挑家具，我想先聽聽你比較在意款式還是實用性？","等你確認完工地進度後，我們再一起討論後續安排，你覺得這樣好嗎？"]}'),
    ["我想先陪你去工地看看，也想知道你預計什麼時候出發，可以一起安排嗎？", "你剛才提到下午要挑家具，我想先聽聽你比較在意款式還是實用性？", "等你確認完工地進度後，我們再一起討論後續安排，你覺得這樣好嗎？"]);
  assertEquals(parseGroupSuggestedReplies('{"suggestions":["等你確認完工地進度後，我們再一起討論後續安排，你覺得這樣好嗎？","我想先陪你去工地看看，也想知道你預計什麼時候出發，可以一起安排嗎？","你剛才提到下午要挑家具，我想先聽聽你比較在意款式還是實用性？"]}'),
    ["等你確認完工地進度後，我們再一起討論後續安排，你覺得這樣好嗎？", "我想先陪你去工地看看，也想知道你預計什麼時候出發，可以一起安排嗎？", "你剛才提到下午要挑家具，我想先聽聽你比較在意款式還是實用性？"]);
});

Deno.test("recovers dialogue when the JSON wrapper omits or corrupts the speaker id", () => {
  const missingId = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_name: "黎音", content: "*她抬起頭*我在這裡。" }],
  }), roster);
  assertEquals(missingId.errorCode, null);
  assertEquals(missingId.envelope?.speeches[0].speakerId, "b");
  assertEquals(missingId.envelope?.speeches[0].speakerName, "黎音");

  const malformedId = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "not-a-roster-id", content: "*夜辰放下杯子*我知道了。" }],
  }), roster);
  assertEquals(malformedId.errorCode, null);
  assertEquals(malformedId.envelope?.speeches[0].speakerId, "a");

  const unknownIdTextAlias = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "not-a-roster-id", text: "*夜辰放下杯子*我已經知道了。" }],
  }), roster);
  assertEquals(unknownIdTextAlias.errorCode, null);
  assertEquals(unknownIdTextAlias.envelope?.speeches[0].speakerId, "a");
  assertEquals(unknownIdTextAlias.envelope?.speeches[0].content.includes("我已經知道了"), true);
});

Deno.test("recovers usable text from a JSON reply field even when the expected envelope is absent", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    reply: "*黎音望向門口*我剛好也要出門。",
    phone_updates: "provider omitted the expected array",
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.speeches[0].content, "*黎音望向門口*我剛好也要出門。");
});

Deno.test("accepts provider speech text field used by actual group generation", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "b", text: "*黎音抬起眼*我聽見了。" }],
    phone_updates: [],
    suggested_replies: ["選項一", "選項二", "選項三"],
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.speeches[0].speakerId, "b");
  assertEquals(result.envelope?.speeches[0].content, "*黎音抬起眼*\n黎音：我聽見了。");
});

Deno.test("recovers complete speech text from a damaged JSON wrapper instead of dropping the turn", () => {
  const damaged = '{"speeches":[{"speaker_id":"not-a-roster-id","text":"*夜辰放下杯子*\\n夜辰：我已經聽見了，先讓我把事情說清楚。"}],"phone_updates":';
  const result = parseGroupTurnEnvelopeDetailed(damaged, roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.speeches.length, 1);
  assertEquals(result.envelope?.speeches[0]?.speakerName, "夜辰");
  assertEquals(result.envelope?.speeches[0]?.content.includes("我已經聽見了"), true);
});

Deno.test("removes redundant active-character prefix before a nested NPC label", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", text: "夜辰：我哥：我先走了。" }],
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.speeches[0].content, "我哥：我先走了。");
});

Deno.test("labels group dialogue with its active speaker and preserves a narrated NPC speaker", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{
      speaker_id: "a",
      text: [
        "*夜辰看了你一眼。*",
        "你這反應倒是挺有趣。",
        "*我哥擺了擺手，然後說*",
        "我就不了，我太累了先去洗洗睡了。",
        "*夜辰回頭看向你。*",
        "那我陪你走一段。",
      ].join("\n"),
    }],
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.speeches[0].content, [
    "*夜辰看了你一眼。*",
    "夜辰：你這反應倒是挺有趣。",
    "*我哥擺了擺手，然後說*",
    "你哥：我就不了，我太累了先去洗洗睡了。",
    "*夜辰回頭看向你。*",
    "夜辰：那我陪你走一段。",
  ].join("\n"));
});


Deno.test("accepts only the canonical group phone_updates notifications contract", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", text: "*夜辰抬眼看向你。*\\n\\n夜辰：我知道了。" }],
    phone_updates: [{
      character_id: "a",
      notifications: [{ title: "👔夜辰衣著/姿勢", body: "夜辰穿著深色襯衫，站在客廳窗邊。" }],
    }],
    story_world_state: { story_time: "2026-11-16 19:30", story_location: "蘇清雅的辦公室" },
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.phoneUpdates[0].notifications[0].body, "夜辰穿著深色襯衫，站在客廳窗邊。");
  assertEquals(result.envelope?.storyWorldState, { storyTime: "2026-11-16 19:30", storyLocation: "蘇清雅的辦公室" });
});

Deno.test("does not interpret current_time/current_location aliases as canonical group world state", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    story_world_state: { current_time: "2026-11-16 19:30", current_location: "百貨公司火鍋店" },
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.storyWorldState, null);
});

Deno.test("does not interpret legacy notice or updates aliases as canonical group phone updates", () => {
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [{ character_id: "a", notice: [{ title: "👔夜辰衣著/姿勢", body: "不應被讀取" }] }],
  }), roster);
  assertEquals(result.errorCode, null);
  assertEquals(result.envelope?.phoneUpdates[0].notifications[0].body, "目前沒有足夠資訊");
});

Deno.test("group phone snapshots follow title across reorder and reject stale index-only matches", () => {
  const speaker = {
    id: "a", name: "夜辰",
    phoneSettings: { noticePrompts: ["工作進度|只列未完成工作", "今日穿搭|依場景更新"] },
    phoneNotifications: [
      { field_index: 0, title: "今日穿搭", body: "深色襯衫" },
      { field_index: 1, title: "工作進度", body: "完成報告" },
    ],
  };
  assertEquals(filterGroupPhoneNotificationsToConfiguredFields(speaker), [
    { title: "工作進度", body: "完成報告", field_index: 0 },
    { title: "今日穿搭", body: "深色襯衫", field_index: 1 },
  ]);
  const repurposed = {
    ...speaker,
    phoneSettings: { noticePrompts: ["私人行程|僅列目前行程", "今日穿搭|依場景更新"] },
  };
  assertEquals(filterGroupPhoneNotificationsToConfiguredFields(repurposed), [
    { title: "今日穿搭", body: "深色襯衫", field_index: 1 },
  ]);
});


Deno.test("group phone stable field id survives a renamed and reordered author field", () => {
  const speaker = {
    id: "a", name: "夜辰",
    phoneSettings: { noticePrompts: [
      { id: "field-work", display: "工作進度", instruction: "只列未完成" },
      { id: "field-outfit", display: "今日穿搭", instruction: "依場景更新" },
    ] },
    phoneNotifications: [
      { field_index: 0, field_id: "field-outfit", title: "舊穿搭標題", body: "深色襯衫" },
      { field_index: 1, field_id: "field-work", title: "工作進度", body: "完成報告" },
    ],
  };
  assertEquals(filterGroupPhoneNotificationsToConfiguredFields(speaker), [
    { title: "工作進度", body: "完成報告", field_index: 0, field_id: "field-work" },
    { title: "今日穿搭", body: "深色襯衫", field_index: 1, field_id: "field-outfit" },
  ]);
});


Deno.test("group stale stable field ids never fall back to title or index", () => {
  const speaker = {
    id: "a",
    name: "夜辰",
    phoneSettings: { noticePrompts: [
      { id: "replacement-field-id", display: "今日穿搭", instruction: "新版欄位" },
    ] },
    phoneNotifications: [{
      field_index: 0,
      field_id: "deleted-field-id",
      title: "今日穿搭",
      body: "舊欄位內容不可移植",
    }],
  };
  assertEquals(filterGroupPhoneNotificationsToConfiguredFields(speaker), []);

  const parsed = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{ speaker_id: "a", content: "有效角色發言" }],
    phone_updates: [{
      character_id: "a",
      notifications: [{
        field_index: 0,
        field_id: "deleted-field-id",
        title: "今日穿搭",
        body: "舊欄位模型狀態不可寫入新欄位",
      }],
    }],
  }), [speaker]);
  assertEquals(parsed.errorCode, null);
  assertEquals(parsed.envelope?.phoneUpdates[0].notifications, [{
    title: "今日穿搭",
    body: "目前沒有足夠資訊",
    field_index: 0,
    field_id: "replacement-field-id",
  }]);
});


Deno.test("group legacy synthetic field ids can migrate by canonical title", () => {
  const speaker = {
    id: "a",
    name: "夜辰",
    phoneSettings: { noticePrompts: [
      { id: "legacy-0-hash", display: "今日穿搭", instruction: "依場景更新" },
    ] },
    phoneNotifications: [{
      field_index: 0,
      field_id: "legacy-0",
      title: "今日穿搭",
      body: "既有舊狀態",
    }],
  };
  assertEquals(filterGroupPhoneNotificationsToConfiguredFields(speaker), [{
    title: "今日穿搭",
    body: "既有舊狀態",
    field_index: 0,
    field_id: "legacy-0-hash",
  }]);
});


Deno.test("strips duplicated phone and world metadata from group speech content", () => {
  const escapedQuote = String.fromCharCode(92) + String.fromCharCode(34);
  const result = parseGroupTurnEnvelopeDetailed(JSON.stringify({
    speeches: [{
      speaker_id: "a",
      content: "*她抬起頭看向對方。*\n黎音：我已經準備好了。," + "\n  " + escapedQuote + "phone_updates" + escapedQuote + ": []," + "\n  " + escapedQuote + "story_world_state" + escapedQuote + ": {}",
    }],
    phone_updates: [{ character_id: "a", notifications: [] }],
    story_world_state: { story_time: "晚上", story_location: "客廳" },
  }), [{ id: "a", name: "黎音" }]);
  assertEquals(result.envelope?.speeches[0].content, "*她抬起頭看向對方。*\n黎音：我已經準備好了。");
  assertEquals(result.warningCount > 0, true);
});
