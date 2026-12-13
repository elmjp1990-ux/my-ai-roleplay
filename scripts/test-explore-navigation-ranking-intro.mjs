import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('index.html', 'utf8');
const appSource = html + '\n' + readFileSync('app.js', 'utf8');
const styles = readFileSync('index-shell.css', 'utf8');
const cityMap = readFileSync('city-map.js', 'utf8');
const migration = readFileSync('supabase/migrations/20261126072000_explore_character_leaderboards.sql', 'utf8');
const publicReadMigration = readFileSync('supabase/migrations/20261212172705_restore_public_explore_character_read_fields.sql', 'utf8');
const archiveDiscoveryMigration = readFileSync('supabase/migrations/20261212172829_exclude_archived_characters_from_public_explore.sql', 'utf8');

assert.match(appSource, /go\(\{page:route\.page==='citymap'\?'home':'citymap'\}\)/,
  'Explore navigation must toggle map and traditional Explore only when already on either mode.');
assert.match(appSource, /\['citymap','home','detail','session-detail'\]\.includes\(route\.page\) \? 'citymap'/,
  'Map and traditional Explore should share the active Explore navigation state.');
assert.doesNotMatch(cityMap, /city-map-traditional|data-action="city-traditional"/,
  'The redundant traditional Explore shortcut must be removed from the map.');

assert.match(appSource, /data-action="popular-period" data-period="all"/);
assert.match(appSource, /data-action="popular-period" data-period="month"/);
assert.match(appSource, /data-action="popular-period" data-period="week"/);
assert.match(appSource, /get_public_character_leaderboard/);
assert.match(appSource, /query\.filter\('tags','cs',JSON\.stringify\(exploreTags\)\)/,
  'JSONB tag filtering must send a JSON array, not a PostgreSQL array literal.');
assert.doesNotMatch(appSource, /query\.contains\('tags',exploreTags\)/,
  'Supabase contains(array) serializes JSONB tags as an invalid PostgreSQL array literal.');
assert.match(appSource, /creator_display_name, account_is_archived/,
  'Public character lists must use the safe boolean archive projection, never the precise archive timestamp.');
assert.match(appSource, /account_is_archived',false/,
  'Explore, popular, and author public-character queries must exclude archived accounts.');
assert.match(appSource, /accountArchivedAt:row\.account_is_archived===true/,
  'Public snapshots must retain only the boolean archive state.');
assert.match(publicReadMigration, /GENERATED ALWAYS AS \(account_archived_at IS NOT NULL\)/);
assert.match(publicReadMigration, /GRANT SELECT \(creator_display_name, account_is_archived\)/);
assert.doesNotMatch(publicReadMigration, /GRANT SELECT[^;]*account_archived_at/s,
  'The precise account archive timestamp must never be publicly readable.');
assert.match(archiveDiscoveryMigration, /account_archived_at IS NULL/,
  'Public RLS and leaderboard discovery must exclude account-archived characters.');
assert.match(appSource, /p_period:popularPeriod/);
assert.match(appSource, /publicCharacterRowsCache\.set\(cacheKey,rows\)/);
assert.match(appSource, /characterIntroPlainText\(c\.intro/);
assert.match(migration, /activity_date >= p\.period_start/);
assert.match(migration, /c\.tags @> pg_catalog\.to_jsonb\(p_tags\)/);
assert.match(migration, /jsonb_array_elements_text/);
assert.match(migration, /EXTRACT\(isodow FROM/);
assert.match(migration, /Asia\/Taipei/);
assert.match(migration, /AFTER INSERT OR UPDATE OF deleted_at ON public\.chat_messages/);
assert.match(migration, /AFTER INSERT OR UPDATE OF deleted_at ON public\.chat_group_messages/);
assert.match(migration, /chat_deletion_character_turn_stats|public\.get_character_turn_counts/,
  'All-time ranking must reuse the canonical cumulative assistant-turn count source.');

assert.match(appSource, /function renderCharacterIntroHtml/);
assert.match(appSource, /const dangerous=new Set\(\['SCRIPT','STYLE','IFRAME'/);
assert.match(appSource, /url\.protocol==='https:'/);
assert.match(appSource, /image\.referrerPolicy='no-referrer'/);
assert.match(appSource, /const maxIntroImages=3/);
assert.match(appSource, /const maxIntroImageUrlLength=2048/);
assert.match(appSource, /if\(renderedIntroImages>=maxIntroImages\)continue/);
assert.match(appSource, /rawSrc\.length>maxIntroImageUrlLength/);
assert.match(appSource, /renderedIntroImages\+\+/,
  'Only valid HTTPS images within the URL limit count toward the three-image allowance.');
assert.match(styles, /\.character-public-intro img\{[^}]*margin:0 auto/);
assert.match(styles, /\.character-public-intro p:has\(img\)\{margin:0\}/,
  'Consecutive intro images must not inherit paragraph spacing.');
assert.match(styles, /\.explore-utility-row\{[^}]*margin:18px 0 10px\}/,
  'Explore utility buttons need breathing room below the latest-activity panel.');
assert.match(styles, /\.explore-shortcuts \{ grid-template-columns:repeat\(4,minmax\(0,1fr\)\); gap:6px; \}/,
  'Mobile Explore category buttons must stay in one four-column row.');
assert.match(styles, /\.popular-period-tabs button\{[^}]*border:1px solid rgba\(155,123,208,\.62\)/,
  'Popular period tabs should use the site purple border.');
assert.match(styles, /\.popular-period-tabs button\.active\{[^}]*border-color:var\(--primary\)/,
  'The selected popular period should retain the site purple border.');
assert.doesNotMatch(appSource, /\$\{e\(replaceRoleplayVariables\(c\.intro/,
  'Full public introduction should render through the safe HTML renderer, not be escaped as plain text.');
assert.match(appSource, /data-action="remove-explore-tag"/,
  'Applied Explore tags must be removable without reopening the picker.');

console.log('Explore navigation, global leaderboards, safe public intro HTML, and removable tags passed.');
