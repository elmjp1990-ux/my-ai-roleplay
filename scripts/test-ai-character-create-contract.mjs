import assert from "node:assert/strict";
import fs from "node:fs";

const app=fs.readFileSync("app.js","utf8");
const edge=fs.readFileSync("supabase/functions/ai-character-create/index.ts","utf8");
const billing=fs.readFileSync("supabase/migrations/20261219170000_ai_character_creation_billing.sql","utf8");
const imageDelete=fs.readFileSync("supabase/functions/ai-character-image-delete/index.ts","utf8");
const supabaseConfig=fs.readFileSync("supabase/config.toml","utf8");

assert.match(app,/Number\(\$\('aiImageCount'\)\.value\)\*4/);
assert.match(app,/每張圖片4鑽石/);
assert.match(app,/functions\.invoke\('ai-character-create'/);
assert.match(app,/generated\.personality_profile/);
assert.match(app,/encounterScheduleDescription:generated\.encounter_schedule_description/);
assert.match(app,/phoneSettings:generated\.phone_settings/);
assert.match(app,/尚未上傳圖片/);
assert.match(app,/imageMissingPlaceholder/);
assert.match(app,/圖片生成失敗，圖片費用已退還/);
assert.doesNotMatch(app,/AI尚未串接，這次只建立可編輯草稿/);
assert.match(edge,/auth\.getUser\(\)/);
assert.match(edge,/begin_ai_character_creation/);
assert.match(edge,/POYOZZ_DEFAULT_CHAT_MODEL/);
assert.match(edge,/responseFormat:\{type:"json_object"\}/);
assert.match(edge,/characterTextLength=\(value:unknown\)/,
  "AI-generated character fields must use the same grapheme-aware character count as the editor");
assert.match(edge,/new Intl\.Segmenter\("zh-Hant",\{granularity:"grapheme"\}\)/,
  "AI character creation must count user-visible grapheme clusters consistently");
assert.match(edge,/characterTextLength\(row\(character\.personality_profile\)\.coreTraits\)>15000/,
  "AI character creation must enforce the full 15000-character personality limit");
assert.match(edge,/角色手機欄位名稱與內容生成指示不設字數上限/,
  "AI-generated phone text fields must not have a character cap");
assert.ok(edge.includes("https://openrouter.ai/api/v1/images"));
assert.match(edge,/aspect_ratio:'3:4',output_format:'png'/);
assert.match(edge,/Korean-style semi-realistic anime illustration/);
assert.match(edge,/luxurious detailed painterly rendering/);
assert.match(edge,/polished thick-paint brushwork and layered soft shading/);
assert.match(edge,/same visual world as POYOZZ scene illustrations/);
assert.match(edge,/Avoid flat cel-shading, chibi/);
assert.doesNotMatch(edge,/resolution:"1K"/);
assert.match(edge,/refund\(true\)/);
assert.match(edge,/complete_ai_character_creation/);
assert.match(billing,/base_cost integer NOT NULL CHECK \(base_cost=30\)/);
assert.match(billing,/image_cost integer NOT NULL CHECK \(image_cost=image_count\*4\)/);
assert.match(billing,/FOR UPDATE/);
assert.match(billing,/REVOKE ALL ON FUNCTION public\.begin_ai_character_creation/);
assert.match(billing,/GRANT EXECUTE ON FUNCTION public\.begin_ai_character_creation\(uuid,uuid,integer\) TO service_role/);
assert.match(app,/draftPrimaryIllustrationPath=generatedImages\[0\]\?\.path/);
assert.match(app,/角色正在生成中/);
assert.match(app,/請稍後回來查看/);
assert.match(app,/state\.characters\.unshift\(\{\.\.\.draftCharacter,image:draftImage/);
assert.match(app,/renderAIGeneratedImagesGallery/);
assert.match(app,/data-ai-image-select/);
assert.match(app,/data-ai-image-delete/);
assert.match(app,/data-ai-image-preview/);
assert.match(app,/主要角色圖片目前只開放1張/);
assert.match(app,/visibility:'private',aiGeneratedDraft:true/);
assert.match(app,/AI 生成圖片（最多 4 張）/);
assert.match(app,/尚未生成圖片/);
assert.match(app,/AI 角色已生成，已放入創建角色列表/);

assert.ok(app.includes("id:old?.id || (draftCharacter?.aiGeneratedDraft ? draftCharacter.id : id()),name,"));
assert.match(app,/status:c\?\.aiGeneratedDraft\?'loaded':'idle'/,
  "AI-generated local drafts must bypass cloud illustration hydration and be editable before first save");
assert.match(app,/if\(c\?\.id&&!c\?\.aiGeneratedDraft\)editorCloudRefreshController\.start\(c\.id\)/,
  "AI-generated drafts must not be fetched from characters before the author saves them");
assert.match(app,/if\(route\.id&&!isAiGeneratedDraft\)/,
  "AI-generated drafts must render without requiring an existing characters row");
assert.match(app,/if \(route\.id && !c\.aiGeneratedDraft\)/,
  "AI-generated drafts must not fetch a cloud encounter schedule before first save");
assert.match(app,/if \(route\.id && !c\.aiGeneratedDraft && \(editorIllustrationHydration/,
  "AI-generated draft images must not trigger cloud illustration hydration before first save");

assert.match(edge,/r2-memory-storage\.ts/);
assert.match(edge,/putR2Object\(path,bytes,'image\/png'\)/);
assert.match(edge,/signR2ReadUrl\(path,604800\)/);
assert.match(edge,/deleteR2Object\(path\)/);
assert.match(edge,/ai-character-illustrations\//);
assert.doesNotMatch(edge,/admin\.storage\.from\(/);
assert.match(app,/functions\.invoke\('ai-character-image-delete'/);
assert.match(imageDelete,/auth\.getUser\(token\)/);
assert.match(imageDelete,/exact account-scoped R2 prefix/);
assert.match(imageDelete,/ai-character-illustrations\//);
assert.match(imageDelete,/deleteR2Object\(path\)/);
assert.match(supabaseConfig,/\[functions\.ai-character-image-delete\]/);
assert.match(edge,/character_id:characterId/);
assert.doesNotMatch(edge,/data:image\/png;base64/);
console.log("AI character creation contract checks passed.");
