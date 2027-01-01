import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const admin = readFileSync("admin.js", "utf8");
const edge = readFileSync("supabase/functions/admin-data/index.ts", "utf8");

assert.match(admin, /id="contentTargetIds"[^>]*multiple/,
  "targeted content must use a multi-select player picker");
assert.match(admin, /payload\.target_players\s*\|\|\s*\[\]/,
  "content editor must receive the player directory");
assert.match(admin, /id="contentTargetSearch"[^>]*type="search"/,\n  "targeted player picker must provide a search field");\nassert.match(admin, /option\.hidden=!!query/,\n  "player search must filter options without clearing selected recipients");\nassert.match(admin, /selectedOptions\)\.map\(option=>option\.value\)/,
  "save must submit selected player IDs rather than free-form text");
assert.match(admin, /既有指定玩家/,
  "existing recipients outside the latest player page must remain selectable when editing");
assert.match(admin, /請至少選擇一位指定玩家/,
  "client must explain when a selected audience has no recipients");
assert.match(edge, /target_players\s*:\s*players\.data\s*\?\?\s*\[\]/,
  "content API must return player choices");
assert.match(edge, /admin\.from\("profiles"\)[\s\S]*?\.in\("id", targetIds\)/,
  "server must validate every selected recipient against profiles");
assert.match(edge, /target_players_not_found/,
  "server must reject unknown recipient IDs");
assert.match(edge, /rawTargetIds\.length > 500/,
  "server must enforce the 500-recipient limit");

console.log("Admin content recipient picker contract passed.");
