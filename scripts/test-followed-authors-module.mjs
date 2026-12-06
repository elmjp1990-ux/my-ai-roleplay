import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const appSource = html + '\n' + fs.readFileSync('app.js', 'utf8');
const moduleSource = fs.readFileSync('followed-authors.js', 'utf8');

const moduleTag = '<script src="./followed-authors.js"></script>';
assert.ok(!html.includes(moduleTag), 'Followed authors module must not load during initial page parsing.');
assert.ok(appSource.includes("loadRuntimeModule('./followed-authors.js')"),
  'Followed authors module must load on demand when the followed-authors page is opened.');
const adapterStart = appSource.indexOf('async function renderFollowedAuthors()');
const charactersStart = appSource.indexOf('/* Characters */', adapterStart);
assert.ok(adapterStart >= 0 && charactersStart > adapterStart && charactersStart - adapterStart < 900,
  'index.html must retain only a thin followed-authors adapter.');
assert.match(appSource.slice(adapterStart, charactersStart), /window\.PoyozzFollowedAuthors\?\.render/);

assert.match(moduleSource, /global\.PoyozzFollowedAuthors = Object\.freeze/);
assert.match(moduleSource, /async render\(dependencies\)/);
assert.doesNotMatch(moduleSource, /async function render\(dependencies\)/);
for (const dependency of [
  '$', 'currentUser', 'getRoute', 'getSupabaseClient', 'isUuid', 'state',
  'loadPublicAuthorLatestCharacters', 'author', 'ICON', 'e', 'avatar', 'card', 'persist', 'toast'
]) {
  assert.ok(moduleSource.includes(dependency), 'App-owned dependency must be explicit: ' + dependency);
}
for (const contract of [
  "from('author_follows')", "from('public_profiles')",
  "eq('follower_id',current.userId)", "order('created_at',{ascending:false})",
  "getRoute()?.page !== 'followed-authors'", "最新公開角色",
  '你還沒有追蹤任何作者。', '讀取失敗，請重新整理後再試。'
]) {
  assert.ok(moduleSource.includes(contract), 'Followed authors behavior is missing: ' + contract);
}
assert.doesNotMatch(moduleSource, /window\.mySupabase/,
  'The extracted module must receive the Supabase client through dependency injection.');

console.log('Followed authors module extraction and dependency contract passed.');

assert.ok(moduleSource.includes("entry.hasMore?'<button type=\"button\" class=\"followed-author-more\""));
assert.ok(!moduleSource.includes("entry.total"));

assert.match(moduleSource, /createState\('followedAuthors'/, 'Followed authors must use the shared pagination state.');
assert.doesNotMatch(moduleSource, /renderGeneration|current\.total/, 'Unused pagination generation and total-count state must stay removed.');


const authorPreviewLoader = appSource.slice(
  appSource.indexOf("async function loadPublicAuthorLatestCharacters"),
  appSource.indexOf("let publicCharactersLoadPromise", appSource.indexOf("async function loadPublicAuthorLatestCharacters"))
);
assert.match(authorPreviewLoader, /client\.rpc\('get_public_author_latest_characters'/);
assert.match(authorPreviewLoader, /offset\+=10/);
assert.doesNotMatch(authorPreviewLoader, /\.from\('characters'\)/);
