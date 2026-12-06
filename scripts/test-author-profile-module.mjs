import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const appSource = html + '\n' + fs.readFileSync('app.js', 'utf8');
const moduleSource = fs.readFileSync('author-profile.js', 'utf8');

const moduleTag = '<script src="./author-profile.js"></script>';
assert.ok(!html.includes(moduleTag), 'Author profile module must not load during initial page parsing.');
assert.ok(appSource.includes("loadRuntimeModule('./author-profile.js')"),
  'Author profile module must load on demand when the author page is opened.');

const adapterStart = appSource.indexOf('async function renderAuthor()');
const favoritesStart = appSource.indexOf('async function renderFavorites({loadMore=false}={})', adapterStart);
assert.ok(adapterStart >= 0 && favoritesStart > adapterStart && favoritesStart - adapterStart < 1_100,
  'index.html must retain only a thin author-profile adapter.');
const adapter = appSource.slice(adapterStart, favoritesStart);
assert.match(adapter, /window\.PoyozzAuthorProfile\?\.render/);
assert.match(adapter, /getSupabaseClient:\(\) => window\.mySupabase/);

assert.match(moduleSource, /global\.PoyozzAuthorProfile = Object\.freeze/);
assert.match(moduleSource, /render\(dependencies\)/);
assert.doesNotMatch(moduleSource, /window\.mySupabase/,
  'The extracted module must receive Supabase access through dependency injection.');

for (const dependency of [
  'route', 'state', 'currentUser', 'author', 'isUuid', 'getSupabaseClient',
  'publicAuthorProfileLoaded', 'hydratePublicAuthorProfile',
  '$', 'e', 'avatar', 'card', 'refreshAuthorFollowState'
]) {
  assert.ok(moduleSource.includes(dependency), 'App-owned dependency must be explicit: ' + dependency);
}

for (const contract of [
  "state.following.includes(a.uid)",
  "character.visibility==='public'",
  "character.cloudPublic!==false",
  "character.localOnly!==true",
  'id="authorFollowerCount"',
  'data-action="follow"',
  'data-action="share"',
  '公開角色',
  '目前沒有公開角色。'
]) {
  assert.ok(moduleSource.includes(contract), 'Author profile behavior is missing: ' + contract);
}

console.log('Author profile module extraction and dependency contract passed.');

assert.match(moduleSource, /page\.observer\?\.disconnect\(\)/, 'Author profile rerenders must disconnect the previous pagination observer.');
assert.match(moduleSource, /createState\('authorCharacters'/, 'Author profile must use the shared pagination state.');
