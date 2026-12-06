import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("index.html", "utf8");
const appSource = html + "\n" + fs.readFileSync("app.js", "utf8");
const cityMap = fs.readFileSync("city-map.js", "utf8");
const authorProfile = fs.readFileSync("author-profile.js", "utf8");
const between = (start, end) => {
  const from = appSource.indexOf(start);
  const to = appSource.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, "missing source block: " + start);
  return appSource.slice(from, to);
};
const publicLoaderStart = appSource.indexOf("function mapPublicCharacterRow(row)");
const publicLoaderEnd = appSource.indexOf("async function loadSupabaseCharacters(user,options={})", publicLoaderStart);
assert.ok(publicLoaderStart >= 0 && publicLoaderEnd > publicLoaderStart, "public character loader boundaries must exist");
const publicLoader = appSource.slice(publicLoaderStart, publicLoaderEnd);

// Keep all public roles available for search, filters, sorting and city schedules,
// while avoiding bulk profile/story/illustration reads for the entire catalogue.
assert.doesNotMatch(publicLoader, /loadCharacterIllustrationAssets|character_illustrations|createSignedUrl|public_profiles|character_stories/);
assert.doesNotMatch(publicLoader, /phone_settings|nsfw_workplace_warning/);
assert.match(publicLoader, /ownerLocal&&Object\.prototype\.hasOwnProperty\.call\(ownerLocal,'phoneSettings'\)/);
assert.match(publicLoader, /cachedPublic&&Object\.prototype\.hasOwnProperty\.call\(cachedPublic,'phoneSettings'\)/);
assert.match(publicLoader, /image:ownerLocal\?\.image\|\|cachedPublic\?\.image\|\|row\.avatar_url/);
assert.match(publicLoader, /primaryIllustrationPath:ownerLocal\?\.primaryIllustrationPath\|\|cachedPublic\?\.primaryIllustrationPath/);
assert.match(publicLoader, /galleryIllustrations:ownerLocal\?\.galleryIllustrations\|\|cachedPublic\?\.galleryIllustrations\|\|\[\]/);
assert.match(publicLoader, /publicIllustrationsLoaded:ownerLocal\?\.publicIllustrationsLoaded===true\|\|cachedPublic\?\.publicIllustrationsLoaded===true/);
assert.match(publicLoader, /opening:ownerLocal\?\.opening\|\|cachedPublic\?\.opening\|\|''/);

// Public catalogue rows are cached briefly and invalidated after this account changes a character.
const publicRowsCache = between("let publicCharacterRowsCache = new Map();", "async function loadPublicSupabaseCharactersImpl({loadMore=false,characterId=null}={})");
assert.match(publicRowsCache, /Date\.now\(\)-publicCharacterRowsCacheAt<30000/);
assert.match(publicRowsCache, /publicCharacterRowsInflight/);
assert.match(publicRowsCache, /publicCharacterRowsCacheVersion/);
assert.match(publicLoader, /const rowsVersion=publicCharacterRowsCacheVersion/);
assert.match(publicLoader, /if\(!characterId&&rowsVersion!==publicCharacterRowsCacheVersion\)[\s\S]*?loadPublicSupabaseCharactersImpl\(\{loadMore:false\}\)/);
assert.match(appSource, /upsert\(row, \{ onConflict: 'id' \}\);[\s\S]{0,180}invalidatePublicCharacterRowsCache\(\);/);
assert.match(appSource, /rpc\('soft_delete_character',[\s\S]{0,300}invalidatePublicCharacterRowsCache\(\);/);

// Opening text remains a chat-startup concern; detail hydration only loads creator-only runtime settings.
assert.match(appSource, /async function hydratePublicCharacterDetailMetadata\(characterId\)/);
assert.match(appSource, /publicCharacterDetailMetadataLoaded\.has\(characterId\)/);
assert.match(appSource, /async function hydratePublicAuthorProfile\(authorId\)/);
assert.match(appSource, /publicAuthorProfileLoaded\.has\(authorId\)/);
assert.match(authorProfile, /publicAuthorProfileLoaded\.has\(authorId\)/);
assert.match(appSource, /if\(c\.authorId\)void hydratePublicAuthorProfile\(c\.authorId\)/);
const detailMetadata = between("async function hydratePublicCharacterDetailMetadata", "async function hydratePublicCharacterIllustrations");
assert.match(detailMetadata, /\.select\('phone_settings,nsfw_workplace_warning'\)/);
assert.doesNotMatch(detailMetadata, /character_stories|opening_message|current\.opening/);
assert.match(detailMetadata, /current\.phoneSettings=/);
assert.match(detailMetadata, /current\.nsfwWorkplaceWarning=/);
assert.match(appSource, /\.select\('id,handle,nickname,avatar_url,bio,follower_count'\)/);
assert.doesNotMatch(appSource, /data-character-opening/);
const detailRender = between("function renderDetail()", "async function loadCharacterTurnCounts");
assert.doesNotMatch(detailRender, /<h3>開場白<\/h3>|data-character-opening/);
assert.match(detailRender, /<div class="row wrap" data-character-actions>/);
assert.ok(detailRender.indexOf("data-character-actions") > detailRender.indexOf("角色介紹"));
assert.ok(detailRender.indexOf("data-character-actions") > detailRender.indexOf("(c.tags || []).map(tagButton)"));
assert.match(appSource, /data-character-author-name/);

// Primary art is fetched only for visible cards, an opened detail, or a selected city character.
assert.match(appSource, /const publicCharacterIllustrationHydration = new Map\(\)/);
assert.match(appSource, /async function hydratePublicCharacterIllustrations\(characterId\)/);
assert.match(appSource, /publicCharacterIllustrationHydration\.has\(characterId\)/);
assert.match(appSource, /async function loadPublicCharacterPrimaryIllustration\(characterId\)/);
assert.match(appSource, /\.eq\(['"]asset_type['"],['"]primary['"]\)/);
assert.match(appSource, /\.limit\(1\)/);
assert.match(appSource, /loadPublicCharacterPrimaryIllustration\(characterId\)/);
assert.match(appSource, /current\.publicIllustrationsLoaded=true/);
assert.match(appSource, /document\.querySelector\('\.detail-portrait \.detail-image'\)/);
assert.match(appSource, /data-character-primary-illustration=/);
assert.match(appSource, /function observePublicCharacterIllustrationCards\(root\)/);
assert.match(appSource, /observePublicCharacterIllustrationCards\(grid\)/);
assert.match(appSource, /observePublicCharacterIllustrationCards\(\$\('view'\)\)/);
assert.match(appSource, /new IntersectionObserver\(entries=>/);
assert.match(cityMap, /person\.cloudPublic===true&&!image&&person\.publicIllustrationsLoaded!==true/);
assert.match(cityMap, /cityVideo\.poster=safeImage\(person\.image\)/);
assert.match(cityMap, /locationModal\.dataset\.cardMode===mode&&card\.dataset\.page===String\(page\)/);
assert.match(appSource, /route\.page==='detail'&&c\.cloudPublic===true&&!c\.owner/);

// Encounter gallery and owner/editor asset hydration remain unchanged.
assert.match(appSource, /async function hydrateEncounterGalleryIllustration\(characterId,illustrationId=null\)/);
assert.match(appSource, /async function hydrateCharacterIllustrationsIntoEditor\(characterId\)/);
console.log("Public character detail payload lazy-loading tests passed.");
