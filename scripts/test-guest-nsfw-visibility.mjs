import fs from 'node:fs';
import assert from 'node:assert/strict';

const html = fs.readFileSync('index.html', 'utf8');
const appSource = html + '\n' + fs.readFileSync('app.js', 'utf8');
const start = appSource.indexOf('function canViewCharacterNsfw(character)');
const end = appSource.indexOf('\nfunction availableExploreTags()', start);
assert.ok(start >= 0 && end > start, 'NSFW visibility guard must exist');
const guard = appSource.slice(start, end);

assert.match(guard, /if \(character\?\.isNSFW !== true\) return true;/);
assert.match(guard, /const uid = currentUser\(\)\?\.uid \|\| null;/);
assert.match(guard, /if \(uid && uid === character\.authorId\) return true;/);
assert.match(guard, /if \(!uid\) return false;/);
assert.match(guard, /return currentUserCanViewNsfw\(\);/);
assert.doesNotMatch(guard, /cloudPublic\s*===\s*true/, 'cloudPublic must never bypass the age gate');

const exploreStart = appSource.indexOf('function exploreList()');
const exploreEnd = appSource.indexOf('\nfunction card(', exploreStart);
assert.ok(exploreStart >= 0 && exploreEnd > exploreStart, 'Explore list must exist');
assert.match(appSource.slice(exploreStart, exploreEnd), /canViewCharacterNsfw\(c\)/);

const accessStart = appSource.indexOf('function accessible(c)');
const accessEnd = appSource.indexOf('\nfunction characterIsOffline', accessStart);
assert.ok(accessStart >= 0 && accessEnd > accessStart, 'Character detail access guard must exist');
assert.match(appSource.slice(accessStart, accessEnd), /canViewCharacterNsfw\(c\)/);

console.log('Guest NSFW visibility contract passed.');
