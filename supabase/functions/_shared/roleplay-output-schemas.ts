export const STORY_TURN_RESPONSE_FORMAT = {
  type: "json_schema",
  json_schema: {
    name: "poyozz_story_turn",
    strict: true,
    schema: {
      type: "object",
      properties: {
        reply: { type: "string", description: "長篇主回覆至少 600 個中文字元，目標 600 至 800 個中文字元；只計 reply 字串正文，絕不可把手機、好感、世界狀態、建議回覆或 JSON 其他欄位算入字數。動作與對白交錯呈現。" },
        relationship_event: {
          anyOf: [
            {
              type: "object",
              properties: {
                event_type: { type: "string", enum: ["confession_accepted", "engagement", "marriage", "divorce", "breakup"] },
                player_confirmation: { type: "string" },
                character_confirmation: { type: "string" },
              },
              required: ["event_type", "player_confirmation", "character_confirmation"],
              additionalProperties: false,
            },
            { type: "null" },
          ],
        },
        relationship_initialization: {
          anyOf: [
            {
              type: "object",
              properties: {
                relationship_status: { type: "string", enum: ["single", "dating", "engaged", "married", "divorced"] },
                evidence: { type: "string" },
              },
              required: ["relationship_status", "evidence"],
              additionalProperties: false,
            },
            { type: "null" },
          ],
        },
        affinity_delta: { type: "integer" },
        affinity_reason: { type: "string" },
        phone_events: {
          type: "array",
          description: "每個作者設定欄位恰好輸出一筆最新狀態，field_id 必須沿用作者永久 ID；未變動欄位沿用目前狀態。",
          items: {
            type: "object",
            properties: {
              event_type: { type: "string", enum: ["notification"] },
              title: { type: "string" },
              body: { type: "string" },
              field_index: { type: "integer" },
              field_id: { type: "string" },
            },
            required: ["event_type", "title", "body", "field_index", "field_id"],
            additionalProperties: false,
          },
        },
        suggested_replies: {
          type: "array",
          description: "優先輸出三則不同方向、30 至 90 個中文字的玩家視角回應；玩家動作／旁白以單星號 *...* 包覆，玩家台詞直接呈現且不加「」或任何引號；若本輪只產生一至兩則有效建議，剩餘位置由系統逐則沿用上一回合 AI 產生且未重複的建議；不可輸出角色旁白、角色台詞或公版模板。",
          items: { type: "string", description: "玩家可直接送出的自然回覆，不是角色回覆或旁白。" },
        },
        story_world_state: {
          anyOf: [
            {
              type: "object",
              properties: {
                story_time: { type: "string" },
                story_location: { type: "string" },
              },
              required: ["story_time", "story_location"],
              additionalProperties: false,
            },
            { type: "null" },
          ],
        },
      },
      required: [
        "reply",
        "relationship_event",
        "relationship_initialization",
        "affinity_delta",
        "affinity_reason",
        "phone_events",
        "suggested_replies",
        "story_world_state",
      ],
      additionalProperties: false,
    },
  },
} as const;

export const GROUP_TURN_RESPONSE_FORMAT = {
  type: "json_schema",
  json_schema: {
    name: "poyozz_group_turn",
    strict: true,
    schema: {
      type: "object",
      properties: {
        speeches: {
          type: "array",
          description: "所有角色 speeches.content 正文合計至少 600 個中文字元，目標 600 至 800 個中文字元；只計 speeches.content，不計其他欄位。",
          items: {
            type: "object",
            properties: {
              speaker_id: { type: "string" },
              content: { type: "string" },
            },
            required: ["speaker_id", "content"],
            additionalProperties: false,
          },
        },
        phone_updates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              character_id: { type: "string" },
              notifications: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    field_id: { type: "string" },
                    field_index: { type: "integer" },
                    title: { type: "string" },
                    body: { type: "string" },
                  },
                  required: ["field_id", "field_index", "title", "body"],
                  additionalProperties: false,
                },
              },
            },
            required: ["character_id", "notifications"],
            additionalProperties: false,
          },
        },
        story_world_state: {
          type: "object",
          properties: {
            story_time: { type: "string" },
            story_location: { type: "string" },
          },
          required: ["story_time", "story_location"],
          additionalProperties: false,
        },
        suggested_replies: {
          type: "array",
          description: "恰好三則不同方向、30 至 90 個中文字的玩家視角回應；玩家動作／旁白以單星號 *...* 包覆，玩家台詞直接呈現且不加「」或任何引號；不可輸出角色旁白、角色台詞或公版模板.",
          items: { type: "string", description: "玩家可直接送出的自然回覆，不是角色回覆或旁白。" },
        },
      },
      required: ["speeches", "phone_updates", "story_world_state", "suggested_replies"],
      additionalProperties: false,
    },
  },
} as const;
