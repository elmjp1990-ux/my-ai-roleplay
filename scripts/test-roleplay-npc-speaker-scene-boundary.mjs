import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const guidelines = await readFile(new URL("../supabase/functions/_shared/roleplay-response-guidelines.ts", import.meta.url), "utf8");
const singleTurn = await readFile(new URL("../supabase/functions/chat-turn/index.ts", import.meta.url), "utf8");
const groupTurn = await readFile(new URL("../supabase/functions/group-chat-turn/index.ts", import.meta.url), "utf8");
const encounterScene = await readFile(new URL("../encounter-scene.js", import.meta.url), "utf8");

// Execute the real parser function in isolation so this test checks behavior,
// not merely whether a particular source-code phrase exists.
const parserStart = app.indexOf("function parseRoleplaySegments(");
const parserEnd = app.indexOf("\nfunction renderCharacterSpeechSegments(", parserStart);
assert.notEqual(parserStart, -1, "parser function must exist");
assert.notEqual(parserEnd, -1, "parser extraction boundary must exist");
const parserSource = app.slice(parserStart, parserEnd);
const parseRoleplaySegments = vm.runInNewContext(`${parserSource}; parseRoleplaySegments;`);

const roles = [{ id: "jiang", name: "江辰遠", image: "jiang-avatar.webp" }];
const colleague = parseRoleplaySegments("同事：Una，談戀愛厚？", roles, {
  isUser: true, allowActiveAlias: true,
});
assert.equal(colleague.length, 1);
assert.equal(colleague[0].kind, "temporary");
assert.equal(colleague[0].speakerName, "同事");
assert.equal(colleague[0].characterId, null);
assert.equal(colleague[0].avatar, "");

// Any explicit non-roster label in a player-authored message is supplementary,
// including labels not in the built-in NPC vocabulary.
const unknownNpc = parseRoleplaySegments("櫃台人員：請問有預約嗎？", roles, {
  isUser: true, allowActiveAlias: true,
});
assert.equal(unknownNpc[0].kind, "temporary");
assert.equal(unknownNpc[0].characterId, null);

// A user-invented personal name must work without adding it to any NPC whitelist.
const inventedNameNpc = parseRoleplaySegments("林沐晴：我剛好也要去樓下。", roles, {
  isUser: true, allowActiveAlias: true,
});
assert.equal(inventedNameNpc[0].kind, "temporary");
assert.equal(inventedNameNpc[0].speakerName, "林沐晴");
assert.equal(inventedNameNpc[0].characterId, null);
assert.equal(inventedNameNpc[0].avatar, "");

// Multiple arbitrary third-party labels in one player message must each remain
// independent temporary speakers; neither may inherit the active character avatar.
const multiplePlayerNpcs = parseRoleplaySegments(
  "同事A：早安。\n同事B：會議開始了。\n林沐晴：我也到了。",
  roles,
  { isUser: true },
);
assert.equal(JSON.stringify(multiplePlayerNpcs.map(({kind,speakerName,characterId,avatar}) => ({kind,speakerName,characterId,avatar}))), JSON.stringify(
  [
    {kind:"temporary",speakerName:"同事A",characterId:null,avatar:""},
    {kind:"temporary",speakerName:"同事B",characterId:null,avatar:""},
    {kind:"temporary",speakerName:"林沐晴",characterId:null,avatar:""},
  ]));

// AI-authored invented names must also remain independent supplementary speakers.
const aiInventedNameNpc = parseRoleplaySegments("周予安：我先幫你留個位置。", roles, {
  isUser: false, allowUnknownSpeakers: true,
});
assert.equal(aiInventedNameNpc[0].kind, "temporary");
assert.equal(aiInventedNameNpc[0].speakerName, "周予安");
assert.equal(aiInventedNameNpc[0].characterId, null);

// Multiple AI-created speakers are also independent, regardless of label vocabulary.
const multipleAiNpcs = parseRoleplaySegments(
  "同事A：我先去拿資料。\n同事B：我去通知主管。",
  roles,
  { isUser: false, allowUnknownSpeakers: true },
);
assert.equal(JSON.stringify(multipleAiNpcs.map(({kind,speakerName,characterId,avatar}) => ({kind,speakerName,characterId,avatar}))), JSON.stringify(
  [
    {kind:"temporary",speakerName:"同事A",characterId:null,avatar:""},
    {kind:"temporary",speakerName:"同事B",characterId:null,avatar:""},
  ]));

// A player identity accidentally emitted as a speaker prefix is suppressed, never
// rendered as a character or an unrelated temporary NPC.
const playerIdentityPrefix = parseRoleplaySegments("Una Kao：我已經到了。", roles, {
  isUser: false, allowUnknownSpeakers: true, playerNames: ["Una Kao"],
});
assert.equal(playerIdentityPrefix[0].kind, "user");
assert.equal(playerIdentityPrefix[0].speakerName, "");
assert.equal(playerIdentityPrefix[0].text, "我已經到了。");
const playerSpeechMarkup = app.slice(app.indexOf("function roleplaySegmentHTML("), app.indexOf("// Chat syntax helpers"));
assert.match(playerSpeechMarkup, /roleplay-segment is-player-speech/u,
  "player dialogue must receive its own right-alignable speech wrapper");
assert.match(playerSpeechMarkup, /roleplay-segment is-action/u,
  "asterisk narration must remain an independent action segment");
const chatCss = await readFile(new URL("../index-shell.css", import.meta.url), "utf8");
assert.match(chatCss, /\.message\.user \.roleplay-segment:not\(\.is-action\)\s*\{[^}]*justify-self:end;[^}]*margin-left:auto;/u,
  "every player-authored dialogue segment, including third-party speaker labels, must align to the right");
assert.match(chatCss, /\.message\.user \.roleplay-segment:not\(\.is-action\) \.roleplay-segment-heading\s*\{\s*justify-content:flex-end;/u,
  "speaker labels for player-authored dialogue must follow the right-aligned bubble");
assert.match(chatCss, /\.message\.user \.roleplay-segment:not\(\.is-action\) \.bubble\s*\{\s*margin-left:auto;\s*margin-right:0;/u,
  "the actual speech bubble must anchor to the right even when its in-world speaker is a third party");
assert.match(chatCss, /\.chat-settings-overlay \.chat-settings-save-row\s*\{[^}]*border:0;\s*background:transparent;\s*box-shadow:none;/u,
  "chat background actions must not render a horizontal footer bar");
assert.doesNotMatch(chatCss, /\.message:not\(\.user\) \.roleplay-segment:not\(\.is-action\)/u,
  "AI-authored character and third-party dialogue must not inherit player right alignment");


// Registered character labels must still resolve to the actual character.
const registered = parseRoleplaySegments("江辰遠：我知道了。", roles, { isUser: true });
assert.equal(registered[0].kind, "character");
assert.equal(registered[0].characterId, "jiang");
assert.equal(registered[0].avatar, "jiang-avatar.webp");

// Unlabelled player narration remains a player segment.
const narration = parseRoleplaySegments("*我低頭看著手機。*", roles, { isUser: true });
assert.equal(narration[0].kind, "narration");

// One single-star action may wrap multiple paragraphs and blank lines. The parser
// must keep the entire block as one narration beat for both player and AI messages.
const multilineActionText = "*第一段動作描述，完整保留第一段。\n\n第二段動作描述，不能被切成台詞。\n\n第三段動作描述，直到最後的星號才結束。*";
for (const isUser of [true, false]) {
  const multilineAction = parseRoleplaySegments(multilineActionText, roles, { isUser });
  assert.equal(multilineAction.length, 1);
  assert.equal(multilineAction[0].kind, "narration");
  assert.equal(multilineAction[0].text, multilineActionText);
}
const consecutiveActions = parseRoleplaySegments("*第一段\n跨行結尾*\n*第二段\n也跨行結尾*", roles, { isUser: false });
assert.equal(consecutiveActions.length, 2);
assert.equal(JSON.stringify(consecutiveActions.map(segment => segment.kind)), JSON.stringify(["narration", "narration"]));
assert.equal(consecutiveActions[0].text, "*第一段\n跨行結尾*");
assert.equal(consecutiveActions[1].text, "*第二段\n也跨行結尾*");

const chatLayoutCss = await readFile(new URL("../chat-layout-shell.css", import.meta.url), "utf8");
assert.match(chatLayoutCss, /@media\s*\(max-width:\s*767px\)[\s\S]*?body\.conversation \.chat-main[\s\S]*?width:\s*calc\(100%\s*-\s*2px\)[\s\S]*?margin-inline:\s*1px/u,
  "mobile single-chat shell must keep a 1px gutter on both viewport edges");
assert.match(chatLayoutCss, /body\.group-chat-page:not\(:has\(\.group-wizard\)\) \.chat-main/u,
  "the same 1px mobile gutter must apply to active group chats");

// AI-authored unknown speakers remain supplementary, and active aliases remain supported.
const aiNpc = parseRoleplaySegments("同事：你今天看起來很開心。", roles, {
  isUser: false, allowUnknownSpeakers: true,
});
assert.equal(aiNpc[0].kind, "temporary");
const aiAlias = parseRoleplaySegments("他：我到了。", roles, {
  isUser: false, allowActiveAlias: true,
});
assert.equal(aiAlias[0].kind, "character");
assert.equal(aiAlias[0].characterId, "jiang");

// Both turn handlers consume the shared scene-boundary guideline.
assert.match(singleTurn, /buildRoleplayResponseGuidelines/u);
assert.match(groupTurn, /buildRoleplayResponseGuidelines/u);

// The real single/group render and player-submit call sites must explicitly
// mark player-authored messages so unmatched labels never use the active avatar.
assert.match(app, /parseRoleplaySegments\(displayText, roles, \{isUser:user,allowUnknownSpeakers:!user,playerNames:currentPlayerSpeakerNames\(\)\}\)/u);
assert.match(app, /parseRoleplaySegments\(displayContent,roleplayRoles,\{isUser,allowUnknownSpeakers:!isUser&&!isSystem,playerNames:currentPlayerSpeakerNames\(\)\}\)/u);
assert.match(app, /parseRoleplaySegments\(text, availableRoles, \{isUser:true,playerNames:currentPlayerSpeakerNames\(\)\}\)/u);
assert.match(app, /if \(segment.kind === 'plain'\) return formatMessage\(segment.text \|\| ''\)/u,
  "plain AI content must render without a fabricated speaker name or avatar");
assert.match(app, /if \(segment.kind === 'user'\) \{[\s\S]*?roleplay-segment is-player-speech/u,
  "player speech must be wrapped for right alignment without restoring player identity");
assert.doesNotMatch(app, /currentUser\(\)\?\.nickname \|\| '你'\) \+ '<\/div>' \+ formatMessage\(displayText\)/u,
  "single-chat player messages must not render the account nickname");
assert.match(encounterScene, /parseRoleplaySegments\(source,roles,\{allowUnknownSpeakers:true,playerNames\}\)/u,
  "Encounter must use the same registered-character and supplementary-NPC parser");
assert.match(encounterScene, /encounterBeatMarkup\(beat,speakerCharacter,typeof currentPlayerSpeakerNames==='function'\?currentPlayerSpeakerNames\(\):\[\]\)/u,
  "Encounter must suppress the current player's own identity in speaker labels");
assert.match(app, /const messageInput=\$\('messageInput'\);\s*if\(messageInput\) messageInput\.value='';/u);
assert.match(guidelines, /場景隔離與資訊來源/u);
assert.match(guidelines, /不得把這些內容寫成角色親眼目睹、親耳聽到/u);
assert.match(guidelines, /角色只能知道訊息實際包含的部分/u);
assert.match(guidelines, /有限推測/u);

console.log("NPC parser behavior and single/group scene-boundary contract checks passed.");
