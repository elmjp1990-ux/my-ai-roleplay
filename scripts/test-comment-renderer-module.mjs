import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const appSource = html + '\n' + fs.readFileSync('app.js', 'utf8');
const moduleSource = fs.readFileSync('comment-renderer.js', 'utf8');
const migrationSource = fs.readFileSync('supabase/migrations/20261212140000_fix_whisper_author_identity_redaction.sql', 'utf8');

const moduleTag = '<script src="./comment-renderer.js"></script>';
assert.ok(!html.includes(moduleTag), 'Comment renderer must not load during initial page parsing.');
assert.ok(appSource.includes("loadRuntimeModule('./comment-renderer.js')"),
  'Comment renderer must load on demand when comments are rendered.');

const start = appSource.indexOf('function renderComments()');
const end = appSource.indexOf('async function refreshAuthorFollowState', start);
assert.ok(start >= 0 && end > start && end - start < 900,
  'index.html must retain only a thin comment-renderer adapter.');
const adapter = appSource.slice(start, end);
assert.match(adapter, /window\.PoyozzCommentRenderer\?\.render/);
assert.match(adapter, /cloudCommentHydrationCache/);

assert.match(moduleSource, /global\.PoyozzCommentRenderer = Object\.freeze/);
assert.match(moduleSource, /render\(dependencies\)/);
for (const dependency of [
  '$', 'state', 'route', 'currentUser', 'currentCharacter',
  'author', 'avatar', 'e', 'timeText', 'cloudCommentHydrationCache'
]) {
  assert.ok(moduleSource.includes(dependency), 'Missing injected dependency: ' + dependency);
}

for (const contract of [
  'whisper-redacted-style',
  'whisper-redacted-avatar',
  'const redacted = Boolean(c.redacted)',
  'state.comments[route.id]',
  'cloudCommentHydrationCache.get(cacheKey)',
  'author(parent.authorId).nickname',
  'data-action="comment-like"',
  'data-action="reply"',
  'data-action="translation"',
  'data-action="comment-menu"',
  '該筆評論已被刪除',
  '還沒有評論。'
]) {
  assert.ok(moduleSource.includes(contract), 'Comment rendering behavior is missing: ' + contract);
}

// The module is presentation-only: it must not query Supabase or mutate comment data.
assert.doesNotMatch(moduleSource, /\.from\(|\.rpc\(|\.insert\(|\.update\(|\.delete\(/);

console.log('Comment renderer extraction and presentation contract passed.');

assert.match(moduleSource, /redacted \? '<div class="avatar whisper-redacted-avatar"/);
assert.doesNotMatch(moduleSource, /c\.redacted && c\.whisper && !c\.parentId/);
assert.equal(
  (migrationSource.match(/CASE WHEN safe_rows\.is_redacted THEN NULL::uuid ELSE safe_rows\.author_id END/g) || []).length,
  2,
  'Both safe comment RPCs must null author_id for every redacted whisper row.',
);
assert.equal(
  (migrationSource.match(/CASE WHEN safe_rows\.is_redacted THEN NULL::uuid ELSE safe_rows\.parent_id END/g) || []).length,
  2,
  'Both safe comment RPCs must null parent_id for every redacted whisper row.',
);
assert.doesNotMatch(migrationSource, /NOT cm\.is_deleted\s+AND\s+private\.comment_is_whisper_thread/);
