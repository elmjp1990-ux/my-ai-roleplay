import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const guidelines = await readFile(new URL("../supabase/functions/_shared/roleplay-response-guidelines.ts", import.meta.url), "utf8");

// Player-authored third-party labels must never inherit the sole active character avatar.
assert.match(app, /const activeAlias = !options\.isUser && !role && !isNpcSpeaker && options\.allowActiveAlias && roles\.length === 1/u);
assert.match(app, /同事\|同學\|朋友/u);
assert.match(app, /kind\s*:\s*isNpcSpeaker\s*\?\s*[\'"]temporary[\'"]/u);

// The shared rule is used by both single and group turn generation; assert the
// exact scene-knowledge boundary remains in the shared contract.
assert.match(guidelines, /場景隔離與資訊來源/u);
assert.match(guidelines, /不得把這些內容寫成角色親眼目睹、親耳聽到/u);
assert.match(guidelines, /角色只能知道訊息實際包含的部分/u);
assert.match(guidelines, /有限推測/u);

console.log("NPC speaker attribution and cross-scene knowledge boundary checks passed.");
