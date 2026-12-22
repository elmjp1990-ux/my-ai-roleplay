import assert from "node:assert/strict";
import fs from "node:fs";

const app=fs.readFileSync("app.js","utf8");
const startDialog=app.slice(app.indexOf("async function openNewStoryDialog"),app.indexOf("async function createStorySession"));
const createStory=app.slice(app.indexOf("async function createStorySession"),app.indexOf("async function findExistingStoryChatSessionFallback"));
const actionStart=app.slice(app.indexOf("case 'story-start-mode'"),app.indexOf("case 'start-encounter'"));
const newConversation=app.slice(app.indexOf("case 'new-conversation'"),app.indexOf("case 'resume-chat'"));

assert.match(startDialog,/承接相遇/);
assert.match(startDialog,/開啟全新故事/);
assert.match(startDialog,/function openNewStoryPersonaDialog/);
assert.match(startDialog,/get_my_private_profile_data/);
assert.match(startDialog,/function renderNewStoryPersonaDialog/);
assert.match(startDialog,/不使用人設/);
assert.match(createStory,/persona:String\(personaText\|\|''\)\.trim\(\)/);
assert.match(createStory,/personaCustom:!!String\(personaText\|\|''\)\.trim\(\)/);
assert.match(actionStart,/openNewStoryPersonaDialog\(characterId,mode,sourceId,affinityMode\)/);
assert.match(actionStart,/case 'story-persona-select'/);
assert.match(actionStart,/case 'story-persona-apply'/);
assert.match(actionStart,/createStorySession\(setup\.characterId,setup\.originMode,setup\.sourceEncounterSessionId,setup\.affinityMode,personaText\)/);
assert.match(newConversation,/封存目前劇情並開始全新聊天/);
assert.match(newConversation,/get_latest_settled_encounter_session/);
assert.match(newConversation,/s\.archived=true/);
assert.match(newConversation,/openNewStoryDialog\(c\.id,latestEncounter\|\|null\)/);
assert.doesNotMatch(newConversation,/const existing=Object\.values\(state\.sessions\)/);
console.log("New conversation encounter/persona setup contract checks passed.");
