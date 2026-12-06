import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync('index.html', 'utf8') + '\n' + readFileSync('app.js', 'utf8');
const encounterScene = readFileSync('encounter-scene.js', 'utf8');
assert.ok(html.includes('<script src="./signed-url-manager.js"></script>'));
const helperStart = html.indexOf('const characterIllustrationSignedUrlManager');
const helperEnd = html.indexOf('const characterIllustrationMetadataInflight', helperStart);
const refreshStart = html.indexOf('async function refreshCharacterIllustrationSignedUrl(storagePath) {');
const refreshEnd = html.indexOf('\n}', refreshStart) + 2;
assert.notEqual(helperStart, -1);
assert.notEqual(helperEnd, -1);
assert.notEqual(refreshStart, -1);
assert.ok(refreshEnd > refreshStart);

const adapters = html.slice(helperStart, helperEnd);
assert.match(adapters, /cacheTtlMs:3300000/);
assert.match(adapters, /refreshSkewMs:60000/);
assert.match(adapters, /from\('character-illustrations'\)\.createSignedUrl\(path,3600\)/);
assert.match(adapters, /characterIllustrationSignedUrlManager\.get\(storagePath,\{forceRefresh:options\?\.forceRefresh===true\}\)/);
assert.match(html.slice(refreshStart, refreshEnd), /getCharacterIllustrationSignedUrl\(storagePath,\{forceRefresh:true\}\)/,
  'an image load error must bypass the possibly expired signed URL cache');

const pending = [];
const managers = [];
const sandbox = {
  window: {
    PoyozzSignedUrlManager: {
      create(options) {
        managers.push(options);
        return {
          get(key, requestOptions) {
            pending.push({key,requestOptions});
            return Promise.resolve('https://storage.example/'+key);
          },
          invalidate(key) { pending.push({invalidate:key}); }
        };
      }
    },
    mySupabase: {storage:{from(bucket){return {createSignedUrl(path,expiresIn){return Promise.resolve({data:{signedUrl:'https://storage.example/'+bucket+'/'+path+'/'+expiresIn},error:null});}};}}}
  },
  currentUser:()=>({uid:'user-a'}),
  Map,Date,Error
};
vm.runInNewContext(adapters+'\nglobalThis.testApi={getCharacterIllustrationSignedUrl,getMemoryPhotoSignedUrl,invalidateMemoryPhotoSignedUrl};',sandbox);
assert.equal(managers.length,2);
assert.equal(managers[0].cacheTtlMs,3300000);
assert.equal(managers[0].refreshSkewMs,60000);
assert.equal(managers[0].maxEntries,500);
assert.equal(typeof managers[0].createSignedUrls,'function');
assert.equal(managers[1].cacheTtlMs,240000);
assert.equal(managers[1].refreshSkewMs,15000);
assert.equal(managers[1].maxEntries,250);
assert.equal(typeof managers[1].createSignedUrls,'function');
assert.equal(await sandbox.testApi.getCharacterIllustrationSignedUrl('owner/role.webp',{forceRefresh:true}),
  'https://storage.example/owner/role.webp');
assert.equal(JSON.stringify(pending[0]),JSON.stringify({key:'owner/role.webp',requestOptions:{forceRefresh:true}}));
assert.equal(await sandbox.testApi.getMemoryPhotoSignedUrl('owner/memory.webp'),
  'https://storage.example/user-a:owner/memory.webp');
assert.equal(JSON.stringify(pending[1]),JSON.stringify({key:'user-a:owner/memory.webp',requestOptions:{context:{uid:'user-a'}}}));
sandbox.testApi.invalidateMemoryPhotoSignedUrl('owner/memory.webp','user-a');
assert.equal(JSON.stringify(pending[2]),JSON.stringify({invalidate:'user-a:owner/memory.webp'}));

const encounterRenderStart = encounterScene.indexOf("const dedicatedSprite=safeImage(character?.encounterPortraitImage");
const encounterRenderEnd = encounterScene.indexOf("const title=panel.querySelector('.chat-heading')", encounterRenderStart);
assert.notEqual(encounterRenderStart, -1, 'encounter sprite renderer must exist');
assert.ok(encounterRenderEnd > encounterRenderStart, 'encounter sprite renderer boundary must exist');
const encounterRender = encounterScene.slice(encounterRenderStart, encounterRenderEnd);
assert.match(encounterRender, /if\(existingSprite\.dataset\.encounterSource!==halfBodyImage\)\s*\{/);
assert.match(encounterRender, /existingSprite\.dataset\.encounterSource=halfBodyImage;/);
assert.match(encounterRender, /processEncounterSpriteBackdrop\(existingSprite,halfBodyImage\);/);
assert.match(encounterRender, /existingSprite\.dataset\.encounterSource=halfBodyImage;/);
assert.match(html, /\.upload\(path,blob,\{upsert:false,contentType:blob\.type,cacheControl:'3600'\}\)/);

const galleryHydrationStart = html.indexOf('async function hydrateEncounterGalleryIllustration(');
const galleryHydrationEnd = html.indexOf('\nasync function refreshCharacterIllustrationSignedUrl', galleryHydrationStart);
assert.notEqual(galleryHydrationStart, -1);
assert.ok(galleryHydrationEnd > galleryHydrationStart);
const galleryHydration = html.slice(galleryHydrationStart, galleryHydrationEnd);
assert.match(galleryHydration, /query\.order\('sort_order',\{ascending:true\}\)/);
assert.match(galleryHydration, /query\.limit\(1\)\.maybeSingle\(\)/);
assert.match(galleryHydration, /if\(selectedId\)query=query\.eq\('id',selectedId\)/);

const refreshHandlerStart = html.indexOf("if(!window.__characterIllustrationRefreshHandlerInstalled){");
const refreshHandlerEnd = html.indexOf("\nasync function enqueueCharacterIllustrationCleanup", refreshHandlerStart);
assert.notEqual(refreshHandlerStart, -1);
assert.ok(refreshHandlerEnd > refreshHandlerStart);
const refreshHandler = html.slice(refreshHandlerStart, refreshHandlerEnd);
assert.match(refreshHandler, /image\.dataset\.refreshingSignedUrl==='true'\|\|image\.dataset\.signedUrlRefreshAttempted==='true'\)return;/);
assert.match(refreshHandler, /if\(image\.isConnected&&url\)image\.src=url;/);
assert.match(refreshHandler, /image\.dataset\.signedUrlRefreshAttempted='false';/);
assert.match(refreshHandler, /document\.addEventListener\('load',[\s\S]*?image\.dataset\.signedUrlRefreshAttempted='false';/);
console.log('Passed: signed URL adapter settings, forced refresh delegation, and existing image retry guards.');


const avatarRendererStart=html.indexOf('function characterAvatarMarkup(character,options={})');
const avatarRendererEnd=html.indexOf('function normalizeCharacterTag(value)',avatarRendererStart);
assert.notEqual(avatarRendererStart,-1,'single and group character portraits must share one renderer');
assert.ok(avatarRendererEnd>avatarRendererStart);
const avatarRenderer=html.slice(avatarRendererStart,avatarRendererEnd);
assert.match(avatarRenderer,/data-character-avatar-id/);
assert.match(avatarRenderer,/data-character-avatar-path/);
assert.match(avatarRenderer,/data-character-avatar-fallback-class/);
const avatarRecoveryStart=html.indexOf('async function recoverCharacterAvatarImage(image)');
const avatarRecoveryEnd=html.indexOf('async function loadCityCharacterPage',avatarRecoveryStart);
assert.notEqual(avatarRecoveryStart,-1,'all role avatar failures must use the shared recovery handler');
assert.ok(avatarRecoveryEnd>avatarRecoveryStart);
const avatarRecovery=html.slice(avatarRecoveryStart,avatarRecoveryEnd);
assert.match(avatarRecovery,/refreshCharacterIllustrationSignedUrl\(storagePath\)/,
  'an avatar with a known primary path must force-refresh the signed URL before falling back');
assert.match(avatarRecovery,/loadCharacterPrimaryIllustrationAssets\(\[image\.dataset\.characterAvatarId\]\)/,
  'an avatar without a known path must resolve its primary illustration by character ID');
assert.match(avatarRecovery,/image\.replaceWith\(fallback\)/,
  'a broken avatar must be replaced with the shared name fallback');
assert.match(avatarRecovery,/image\.dataset\.characterAvatarId\|\|image\.dataset\.characterPrimaryIllustration/,
  'the generic opacity handler must not leave broken character avatars darkened');
const groupListAvatarLoaderStart=html.indexOf('async function groupHydrateListRows(groups)');
const groupListAvatarLoaderEnd=html.indexOf('async function groupLoadList',groupListAvatarLoaderStart);
const groupListAvatarLoader=html.slice(groupListAvatarLoaderStart,groupListAvatarLoaderEnd);
assert.match(groupListAvatarLoader,/loadCharacterPrimaryIllustrationAssets\(missingAvatarIds\)/,
  'group list must batch-resolve missing legacy avatar_url values from primary illustrations');
assert.match(groupListAvatarLoader,/primaryIllustrationPath:snapshot\.imagePath\|\|snapshot\.primaryIllustrationPath[\s\S]*?primaryAvatarById\[row\.character_id\]\?\.path/,
  'group list avatar cache must retain the primary Storage path for future signed-URL refresh');

const groupSnapshotMigration = readFileSync(
  'supabase/migrations/20261116170000_preserve_group_character_avatar_snapshots.sql',
  'utf8'
);
assert.match(groupSnapshotMigration, /'imagePath', COALESCE\(v_primary_illustration_path, ''\)/,
  'new group members must retain a stable primary illustration Storage path in their snapshot');
assert.match(groupSnapshotMigration, /'image', CASE WHEN v_primary_illustration_path IS NOT NULL THEN '' ELSE COALESCE\(v_character\.avatar_url, ''\) END/,
  'new group snapshots must retain the avatar URL when no primary illustration exists');
assert.match(groupSnapshotMigration, /AND c\.deleted_at IS NULL/,
  'adding portrait snapshots must not make soft-deleted characters eligible for new groups');

const snapshotPortraitLoaderStart=html.indexOf('async function signCharacterSnapshotPortraits(members)');
const snapshotPortraitLoaderEnd=html.indexOf('async function groupHydrateListRows',snapshotPortraitLoaderStart);
assert.notEqual(snapshotPortraitLoaderStart,-1,'group chat must sign portrait paths preserved in member snapshots');
assert.ok(snapshotPortraitLoaderEnd>snapshotPortraitLoaderStart);
assert.match(html.slice(snapshotPortraitLoaderStart,snapshotPortraitLoaderEnd), /characterIllustrationSignedUrlManager\.getMany/,
  'snapshot portrait paths must be signed in one batch');
const groupListSnapshotStart=html.indexOf('async function groupHydrateListRows(groups)');
const groupListSnapshotEnd=html.indexOf('async function groupLoadList',groupListSnapshotStart);
assert.match(html.slice(groupListSnapshotStart,groupListSnapshotEnd), /snapshot\.imagePath/,
  'group list must use the stable portrait path stored in the member snapshot');
const groupOpenSnapshotStart=html.indexOf('async function groupOpen(groupId)');
const groupOpenSnapshotEnd=html.indexOf('async function groupSendTurn',groupOpenSnapshotStart);
const groupOpenSnapshot=html.slice(groupOpenSnapshotStart,groupOpenSnapshotEnd);
assert.match(groupOpenSnapshot, /snapshot\.imagePath/,
  'group chat must prefer the portrait path stored in the member snapshot');
assert.match(groupOpenSnapshot, /signCharacterSnapshotPortraits\(membersNeedingPortraits\)/,
  'group chat must restore snapshotted portraits without querying deleted character rows');
