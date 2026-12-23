import fs from "node:fs";
import assert from "node:assert/strict";

const frontend = fs.readFileSync("index.html", "utf8") + "\n" + fs.readFileSync("app.js", "utf8");
const start = frontend.indexOf("if (result?.status === 'needs_reconciliation')");
const end = frontend.indexOf("if (result?.status !== 'settled' || invokeError)", start);

assert.ok(start >= 0 && end > start, "frontend must handle needs_reconciliation before generic retry handling");
const block = frontend.slice(start, end);
assert.match(block, /showAmbiguousChatTurnDialog\(\)/, "unresolved turns must open the dedicated ambiguity dialog");
assert.match(block, /persist\(\);/, "the pending turn must be preserved for reconciliation");
assert.doesNotMatch(block, /delete s\.pendingTurn/, "the UI must not discard the stable turn identifiers");

const dialogStart = frontend.indexOf("function showAmbiguousChatTurnDialog()");
const dialogEnd = frontend.indexOf("\nasync function unlockAmbiguousChatTurn", dialogStart);
assert.ok(dialogStart >= 0 && dialogEnd > dialogStart, "the dedicated ambiguity dialog handler must exist");
const dialog = frontend.slice(dialogStart, dialogEnd);
assert.match(dialog, /showDialog\('回覆狀態確認中'/, "the dedicated dialog must retain its status title");
assert.match(dialog, /data-action="chat-pending-unlock"/, "the dialog must expose the safe acknowledgement action");
assert.match(dialog, /知道了/, "the acknowledgement action must be labelled 知道了");
assert.match(dialog, /請先不要再次送出|避免重複生成/, "the dialog must explain that unresolved turns must not be blindly resent");
console.log("Story turn reconciliation UI contract checks passed.");
