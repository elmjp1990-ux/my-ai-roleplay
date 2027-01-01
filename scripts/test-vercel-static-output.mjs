import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const outputDir = path.join(root, 'dist');
const fileBudgets = {
  'LOGO_WEBICON.webp': 20_000,
  'LOGO_WEBLOGO.webp': 40_000,
  'encounter-default-scene.webp': 350_000,
  'index.html': 18_000,
  'admin.html': 10_000,
  'admin.css': 24_000,
  'admin.js': 36_000,
  'admin-config.js': 6_000,
  'admin-data-tables.js': 10_000,
  'runtime-config.js': 1_500,
  'app.js': 700_000,
  'index-shell.css': 51_000,
  'group-chat-list.css': 1_000,
  'city-character-card.css': 2_500,
  'memory-photo-states.css': 7_000,
  'wallet-ui.js': 12_000,
  'chat-keyboard-viewport.js': 8_000,
  'memory-capture.js': 12_000,
  'chat-render-lifecycle.js': 8_000,
  'image-compression.js': 12_000,
  'signed-url-manager.js': 8_000,
  'character-video.js': 14_000,
  'modal-renderer.js': 40_000,
  'phone-modal.js': 24_000,
  'chat-session-sync.js': 22_000,
  'chat-session-messages.js': 15_000,
  'core-utils.js': 4_000,
  'city-map-clock.js': 5_000,
  'city-presence.js': 3_000,
  'city-map.js': 60_000,
  'character-editor-cloud.js': 8_000,
  'encounter-history.js': 6_000,
  'followed-authors.js': 9_000,
  'list-pagination.js': 2_000,
  'notifications-screen.js': 5_000,
  'policy-center.html': 35_000,
  'author-profile.js': 6_000,
  'comment-renderer.js': 5_000,
  'custom-tag-picker.js': 5_000,
  'memory-photo-generation.js': 10_000,
  'memory-album.js': 43_000,
  'memory-photo-capture.js': 13_000,
  'poyozz-ui.css': 40_000,
  'relationship-status.css': 3_000,
  'policy-footer.css': 1_000,
  'memory-album.css': 4_500,
  'diary-ui.css': 3_000,
  'wallet-ui.css': 3_000,
  'store-shop.css': 24_000,
  'phone-ui.css': 12_000,
  'group-author-forms.css': 2_000,
  'group-wizard.css': 3_000,
  'character-illustration-gallery.css': 1_500,
  'ai-generated-character-images.css': 2_000,
  'chat-composer-states.css': 2_000,
  'city-map-ui.css': 16_000,
  'city-location-panel.css': 33_000,
  'chat-layout-shell.css': 1_500,
  'chat-keyboard-viewport.css': 1_000,
  // Scene behavior stays in JS; the presentation rules are independently cached CSS.
  'encounter-scene.js': 18_000,
  'encounter-scene-responsive.css': 30_000,
  'relationship-status-ui.js': 2_000,
  'encounter-scene.css': 5_000,
  'group-opening-presets.js': 16_000,
};
const expectedFiles = Object.keys(fileBudgets).sort();
const assetExtensions = '(?:webp|png|jpe?g|svg|js|css|json|ico|woff2?|ttf|mp4|webm|avif)';

const vercelConfig = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
assert.equal(vercelConfig.buildCommand, 'node scripts/build-vercel-static.mjs');
assert.equal(vercelConfig.outputDirectory, 'dist');
assert.ok(vercelConfig.rewrites?.some((item) => item.source === '/admin' && item.destination === '/admin.html'),
  'The /admin route must rewrite to the standalone admin console.');

assert.ok(fs.existsSync(outputDir), 'Vercel output directory must exist.');

// Prove that the build starts clean and cannot accidentally publish stale files.
const staleSentinel = path.join(outputDir, '__stale_build_artifact__.txt');
fs.writeFileSync(staleSentinel, 'must not be deployed');
execFileSync(process.execPath, [path.join(root, 'scripts/build-vercel-static.mjs')], { cwd: root, stdio: 'pipe' });
assert.ok(!fs.existsSync(staleSentinel), 'Build must remove stale files from the previous output directory.');

const actualFiles = fs.readdirSync(outputDir).sort();
assert.deepEqual(actualFiles, expectedFiles, 'Vercel output must contain only the runtime allowlist.');

// Guard the deployed fixed city map against stale/incomplete scene catalogs.
const cityMapSource = fs.readFileSync(path.join(outputDir, 'city-map.js'), 'utf8');
const fixedCitySceneKeys = [
  'waterfront', 'commercial', 'airport', 'university', 'park', 'shopping-street',
  'department-store', 'hospital', 'night-bar', 'live-house', 'luxury-apartment',
  'apartment', 'convenience-store', 'private-club',
];
const emittedCitySceneKeys = [...cityMapSource.matchAll(/data-place=["']([^"']+)["']/g)].map((match) => match[1]);
assert.deepEqual(emittedCitySceneKeys, fixedCitySceneKeys,
  'Vercel output city map must contain all 14 fixed scene markers in A–N order.');

let totalBytes = 0;
for (const [file, maxBytes] of Object.entries(fileBudgets)) {
  const filePath = path.join(outputDir, file);
  const stat = fs.lstatSync(filePath);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'Runtime output must be a regular file: ' + file);
  assert.ok(stat.size > 0, 'Runtime output must not be empty: ' + file);
  assert.ok(stat.size <= maxBytes, file + ' exceeds its individual deployment budget: ' + stat.size + ' > ' + maxBytes);
  totalBytes += stat.size;
  console.log('  ' + file + ': ' + stat.size + ' bytes / ' + maxBytes + ' byte budget');
}
console.log('Vercel static output total before global budget check: ' + totalBytes + ' bytes / 1,520,000 bytes');
assert.ok(totalBytes <= 1_520_000, 'Vercel static output exceeds the 1.52 MB deployment budget: ' + totalBytes + ' bytes.');

const html = fs.readFileSync(path.join(outputDir, 'index.html'), 'utf8');
const adminHtml = fs.readFileSync(path.join(outputDir, 'admin.html'), 'utf8');
const adminJs = fs.readFileSync(path.join(outputDir, 'admin.js'), 'utf8');
const adminConfigJs = fs.readFileSync(path.join(outputDir, 'admin-config.js'), 'utf8');
const adminTablesJs = fs.readFileSync(path.join(outputDir, 'admin-data-tables.js'), 'utf8');
assert.ok(adminHtml.includes('<link rel="stylesheet" href="./admin.css">'), 'Admin console must load its isolated stylesheet.');
assert.ok(html.includes('<script src="./runtime-config.js"></script>'), 'Player app must load its deployment config before app.js.');
assert.ok(adminHtml.includes('<script src="./runtime-config.js"></script>'), 'Admin console must load its deployment config before admin.js.');
assert.ok(html.indexOf('runtime-config.js') < html.indexOf('app.js'), 'Player runtime config must load before app.js.');
assert.ok(adminHtml.indexOf('runtime-config.js') < adminHtml.indexOf('admin.js'), 'Admin runtime config must load before admin.js.');
const runtimeConfig = fs.readFileSync(path.join(outputDir, 'runtime-config.js'), 'utf8');
assert.ok(runtimeConfig.includes("environment: 'TEST'"), 'Local and CI builds must remain explicitly on TEST.');
assert.ok(runtimeConfig.includes("supabaseUrl: 'https://ouyewoagbmtqehbofrje.supabase.co'"), 'Local and CI builds must use the TEST Supabase URL.');
const buildScript = fs.readFileSync(path.join(root, 'scripts/build-vercel-static.mjs'), 'utf8');
assert.match(buildScript, /Explicit environment builds require POYOZZ_SUPABASE_URL/);
assert.match(buildScript, /A Vercel production deployment must explicitly target POYOZZ PRODUCTION/);
assert.match(buildScript, /Production deployment cannot use the TEST Supabase project/);
assert.match(buildScript, /Supabase URL and publishable key must be configured together/);
assert.doesNotMatch(adminJs, /ouyewoagbmtqehbofrje|sb_publishable_MyTDqAKNTkK4zo7eap8gZA_ZGozHRMd/);
const appJs = fs.readFileSync(path.join(outputDir, 'app.js'), 'utf8');
assert.doesNotMatch(appJs, /ouyewoagbmtqehbofrje|sb_publishable_MyTDqAKNTkK4zo7eap8gZA_ZGozHRMd/);
assert.ok(adminHtml.includes('<script src="./admin-config.js"></script>'), 'Admin console must load its configuration module.');
assert.ok(adminHtml.indexOf('admin-config.js') < adminHtml.indexOf('admin.js'), 'Admin configuration must load before the console script.');
assert.ok(adminConfigJs.includes('POYOZZAdminConfig'), 'Admin configuration module must expose its configuration.');
assert.ok(adminHtml.includes('<script src="./admin.js"></script>'), 'Admin console must load its isolated client script.');
assert.ok(adminHtml.includes('<script src="./admin-data-tables.js"></script>'), 'Admin console must load its extracted data table module.');
assert.ok(adminHtml.indexOf('admin-data-tables.js') < adminHtml.indexOf('admin.js'), 'Admin data table module must load before the console.');
assert.ok(adminJs.includes('/functions/v1/admin-context'), 'Admin browser must call the authenticated context endpoint.');
assert.match(adminJs, /admin-context/);
assert.match(adminJs, /Authorization/);
assert.doesNotMatch(adminJs, /service_role|sb_secret_|SUPABASE_SERVICE_ROLE_KEY/i,
  'The admin browser bundle must not contain privileged Supabase credentials.');
assert.match(adminConfigJs, /admin\.memberships\.read/, 'Admin configuration must expose the authorized membership read module.');
assert.match(adminConfigJs, /automation\.read/, 'Admin configuration must expose the authorized automation read module.');
assert.match(adminTablesJs, /admin-data-toolbar/, 'Admin data modules must use the searchable data toolbar.');
assert.match(adminTablesJs, /admin-pager/, 'Admin data modules must use pagination controls.');
assert.match(adminTablesJs, /admin-export/, 'Admin data tables must provide CSV export.');
assert.match(adminJs, /window\.POYOZZAdminTables/, 'Admin console must consume the extracted table renderer.');
assert.match(adminJs, /automation-jobs/, 'Automation module must expose the live job queue tab.');
assert.match(adminConfigJs, /chats\.read/, 'Admin configuration must expose the chats.read permission.');
assert.match(adminJs, /chat-sessions/, 'Chat diagnostics must expose session metadata tab.');
assert.match(adminJs, /chat-turn-events/, 'Chat diagnostics must expose turn event tab.');
assert.doesNotMatch(adminJs, /moduleGrid|module-tab/, 'A duplicate lower module tab strip must not be rendered.');
assert.match(adminJs, /data-module/, 'Admin module navigation must carry stable module identifiers.');
assert.match(adminJs, /role="tab"/, 'Admin module navigation must use tab semantics.');
assert.match(adminJs, /cost_usd/, 'AI module must display recorded provider costs.');
assert.match(adminJs, /prompt_tokens/, 'AI module must display prompt token usage.');
assert.match(adminJs, /completion_tokens/, 'AI module must display completion token usage.');
assert.match(adminConfigJs, /payments\.read/, 'Admin configuration must expose the payments.read permission.');
assert.match(adminConfigJs, /content\.read/, 'Admin configuration must expose the content.read permission.');
assert.match(adminConfigJs, /assets\.read/, 'Admin configuration must expose the assets.read permission.');
assert.match(adminConfigJs, /system\.read/, 'Admin configuration must expose the system.read permission.');
assert.match(adminJs, /payment-test-requests/, 'Payment module must expose test purchase requests tab.');
assert.match(adminJs, /content-message-templates/, 'Content module must expose event message templates tab.');
assert.match(adminJs, /asset-character-cleanup/, 'Assets module must expose cleanup jobs tab.');
assert.match(adminJs, /system-account-deletion/, 'System module must expose account deletion protection settings tab.');




const memoryAlbumSource = fs.readFileSync(path.join(root, 'memory-album.js'), 'utf8');
const memoryPhotoCaptureSource = fs.readFileSync(path.join(root, 'memory-photo-capture.js'), 'utf8');
assert.ok(html.includes('<script src="./memory-photo-capture.js"></script>'),
  'Memory photo capture workflow must load as its own runtime module.');
assert.match(memoryAlbumSource, /PoyozzMemoryPhotoCapture\?\.install\(\{setUnread:[\s\S]*?persistMemoryPhotoAlbumUnread\(true\)[\s\S]*?clearUnread:clearMemoryPhotoAlbumUnread\}\)/,
  'Memory album must hand off its unread-state callback to the extracted capture module.');
assert.doesNotMatch(memoryAlbumSource, /function captureDialogMarkup|memory-photo-generate-submit/,
  'Capture dialog and generation event handlers must stay outside the album module.');
assert.match(memoryPhotoCaptureSource, /memory-album-r2.*action:'start'/,
  'Extracted capture module must preserve the existing async generation start request.');
assert.match(memoryPhotoCaptureSource, /targetBytes:700\*1024/,
  'Uploaded USER reference images must still be compressed to the 700 KB target.');
const memoryPhotoGenerationSource = fs.readFileSync(path.join(root, 'memory-photo-generation.js'), 'utf8');
assert.ok(html.includes('<script src="./memory-photo-generation.js"></script>'),
  'Memory photo generation polling must load as its own runtime module.');
assert.match(memoryAlbumSource, /PoyozzMemoryPhotoGeneration\.create\(/,
  'Memory album must delegate background generation polling to its extracted module.');
assert.doesNotMatch(memoryAlbumSource, /const activeMemoryPhotoPolls|async function watchMemoryPhotoGeneration/,
  'Memory album must not retain the extracted generation polling implementation.');
assert.match(memoryPhotoGenerationSource, /statusData\?\.status\s*===\s*'succeeded'/,
  'Extracted polling module must preserve successful generation handling.');
assert.match(memoryPhotoGenerationSource, /statusData\?\.status\s*===\s*'failed'/,
  'Extracted polling module must preserve failed generation handling.');
const sourceHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const chatSessionSyncSource = fs.readFileSync(path.join(root, 'chat-session-sync.js'), 'utf8');
const combinedAppSource = sourceHtml + appSource;
assert.ok(html.includes('<script src="./app.js"></script>'), 'Main application must load from the extracted app.js file.');
assert.doesNotMatch(html, /<script\b(?![^>]*\bsrc=)[^>]*>[\s\S]{10000,}<\/script>/i, 'Index HTML must not retain a large inline application script.');
const linkedStylesheets = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/gi)]
  .map(match => match[1].replace("./", ""));
assert.ok(linkedStylesheets.length >= 2, 'Linked stylesheets must be discoverable for static-output checks.');
assert.ok(expectedFiles.includes('city-location-panel.css'), 'City location panel styles must remain in the deployment allowlist.');
assert.doesNotMatch(html, /<link[^>]+city-location-panel\.css/i,
  'City location panel styles must not be eagerly loaded on the initial page.');
const cityLocationPanelMapSource = fs.readFileSync(path.join(root, 'city-map.js'), 'utf8');
assert.ok(cityLocationPanelMapSource.includes("link.href='./city-location-panel.css'"), 'City map must load location panel styles on demand.');
assert.ok(cityLocationPanelMapSource.includes('if(!await ensureCityLocationStyles())'), 'Location panel must wait for its stylesheet before opening.');
assert.ok(cityLocationPanelMapSource.includes('cityLocationStylesPromise=null;resolve(false);'), 'A failed location panel stylesheet request must remain retryable.');
assert.ok(expectedFiles.includes('modal-renderer.js'), 'Modal renderer must remain in the deployment allowlist.');
assert.ok(expectedFiles.includes('phone-modal.js'), 'Phone modal renderer must remain in the deployment allowlist.');
assert.ok(html.includes('<script src="./modal-renderer.js"></script>'), 'Modal renderer must load before the main app script.');
assert.doesNotMatch(html, /<script\b[^>]*\bsrc=["']\.\/phone-modal\.js["']/i,
  'Phone modal renderer must not be eagerly loaded on the initial page.');
assert.match(combinedAppSource, /await loadRuntimeModule\(['"]\.\/phone-modal\.js['"]\)/,
  'Phone modal renderer must load only when the phone UI is opened.');
assert.ok(html.includes('<script src="./modal-renderer.js"></script>'));
const phoneModalSource = fs.readFileSync(path.join(root, 'phone-modal.js'), 'utf8');
assert.match(phoneModalSource, /function renderPhoneModal\(dependencies\)/);
assert.match(phoneModalSource, /get_story_phone_state/);
assert.match(combinedAppSource, /window\.PoyozzPhoneModal/);
assert.ok(html.indexOf('<script src="./list-pagination.js"></script>') < html.indexOf('<script src="./modal-renderer.js"></script>'));
const modalRendererSource = fs.readFileSync(path.join(root, 'modal-renderer.js'), 'utf8');
assert.match(modalRendererSource, /function render\(o, dependencies\)/);
assert.match(modalRendererSource, /case 'environment'/);
assert.match(modalRendererSource, /case 'photo'/);
assert.equal((modalRendererSource.match(/case 'chat-settings':/g) || []).length, 1,
  'Modal renderer must not retain unreachable duplicate chat-settings branches.');
assert.ok(modalRendererSource.includes("data-action=\"remove-session-confirm\"") &&
  modalRendererSource.includes("pageSize('memoryPhotos')") &&
  modalRendererSource.includes("select.value=selected.background||'avatar'"),
  'The single chat-settings branch must retain current deletion confirmation, bounded photo options, and background selection behavior.');

assert.match(combinedAppSource, /window\.PoyozzModalRenderer/);
assert.match(combinedAppSource, /setProfileImage:\s*value\s*=>\s*\{\s*profileImage\s*=\s*value;\s*\}/);
assert.ok(expectedFiles.includes('character-video.js'), 'Character video runtime must remain in the deployment allowlist.');
assert.ok(html.includes('<script src="./character-video.js"></script>'), 'Character video runtime must load before city-map consumers.');
assert.ok(html.indexOf('<script src="./signed-url-manager.js"></script>') < html.indexOf('<script src="./character-video.js"></script>'));
assert.ok(html.indexOf('<script src="./character-video.js"></script>') < html.indexOf('<script src="./city-map.js"></script>'));
assert.ok(expectedFiles.includes('phone-ui.css'), 'Phone modal styles must remain in the deployment allowlist.');
assert.doesNotMatch(html, /<link[^>]+phone-ui\.css/i,
  'Phone modal styles must not be eagerly loaded on the initial page.');
assert.ok(combinedAppSource.includes("link.href = './phone-ui.css'"), 'Phone modal must have an on-demand stylesheet loader.');
assert.ok(phoneModalSource.includes('if (!await ensurePoyozzPhoneStyles())'), 'Phone modal must wait for its stylesheet before rendering.');
assert.ok(combinedAppSource.includes('poyozzPhoneStylesPromise = null; resolve(false);'), 'A failed phone stylesheet request must remain retryable.');
assert.ok(expectedFiles.includes('store-shop.css'), 'Shop styles must remain in the deployment allowlist.');
assert.doesNotMatch(html, /<link[^>]+href=["']\.\/store-shop\.css["']/i,
  'Shop styles must not be eagerly linked on the initial page.');
assert.match(combinedAppSource, /function ensurePoyozzShopStyles\(\)/,
  'The shop stylesheet must have an on-demand loader.');
assert.match(combinedAppSource, /link\.href\s*=\s*['"]\.\/store-shop\.css['"]/,
  'The shop stylesheet loader must target the deployed shop CSS file.');
assert.match(combinedAppSource, /if \(!poyozzShopStylesReady\)/,
  'Shop markup must wait until the deferred stylesheet has loaded.');
assert.match(combinedAppSource, /link\.onerror = \(\) => \{ poyozzShopStylesPromise = null; resolve\(false\); \}/,
  'A failed stylesheet request must remain retryable.');
assert.match(combinedAppSource, /商城樣式載入失敗，請重新嘗試/);
assert.match(combinedAppSource, /retryShopStyles/);
const walletCssSource = fs.readFileSync(path.join(root, 'wallet-ui.css'), 'utf8');
const storeCssSource = fs.readFileSync(path.join(root, 'store-shop.css'), 'utf8');
assert.match(walletCssSource, /\.wallet-modal-cost/);
assert.doesNotMatch(walletCssSource, /\.store-(?:package|night|shop|member)/,
  'Store-only selectors must not remain in the eagerly loaded wallet stylesheet.');
assert.match(storeCssSource, /\.store-shop-hero/);
assert.match(storeCssSource, /\.store-crystal-package/);
for (const legacySelector of [
  'store-package-list', 'store-package-row', 'store-package-copy', 'store-package-main',
  'store-package-amount', 'store-package-bonus', 'store-package-purchase', 'store-package-price',
  'store-package-promo', 'store-night-gem', 'store-gem-orbit', 'store-gem-orbit-two',
  'store-resource-grid', 'store-resource-card', 'store-resource-silver', 'store-bonus-seal',
  'store-package-used-badge', 'store-shop-gem-showcase', 'store-crystal-svg',
]) {
  assert.doesNotMatch(storeCssSource, new RegExp('\\.' + legacySelector + '(?![\\w-])'),
    'Unreferenced legacy shop selector must stay removed: ' + legacySelector);
}
assert.match(storeCssSource, /\.store-member-level-lv[0-5]/,
  'Dynamic member-tier variants must remain available to the shop renderer.');

const cssLinkOrder = ['index-shell.css', 'group-chat-list.css', 'city-character-card.css', 'memory-photo-states.css', 'poyozz-ui.css', 'policy-footer.css'];
const cssLinkPositions = cssLinkOrder.map((file) => linkedStylesheets.indexOf(file));
assert.ok(cssLinkPositions.every((position) => position >= 0), 'Feature CSS files must be linked and included in the runtime output.');
assert.ok(cssLinkPositions.every((position, index) => index === 0 || position > cssLinkPositions[index - 1]),
  'Extracted feature CSS must preserve its original cascade order immediately after the shell stylesheet.');
const shellCssSource = fs.readFileSync(path.join(root, 'index-shell.css'), 'utf8');
const groupCssSource = fs.readFileSync(path.join(root, 'group-chat-list.css'), 'utf8');
const cityCharacterCssSource = fs.readFileSync(path.join(root, 'city-character-card.css'), 'utf8');
const memoryPhotoCssSource = fs.readFileSync(path.join(root, 'memory-photo-states.css'), 'utf8');
assert.match(groupCssSource, /\.group-chat-entry/);
assert.match(cityCharacterCssSource, /\.city-character-bookmark/);
assert.match(cityCharacterCssSource, /@media\s*\(max-width:\s*600px\)/);
assert.match(memoryPhotoCssSource, /#memoryCaptureAvatar/);
assert.match(memoryPhotoCssSource, /\.memory-photo-generating-card/);
assert.match(memoryPhotoCssSource, /\.memory-photo-unread-hint/);

const shopCssSource = fs.readFileSync(path.join(root, 'store-shop.css'), 'utf8');
const shopRenderStart = appSource.indexOf('function renderShop()');
const shopRenderEnd = appSource.indexOf('function renderProfile()', shopRenderStart);
const shopRenderSource = appSource.slice(shopRenderStart, shopRenderEnd);
assert.ok(shopRenderStart >= 0 && shopRenderEnd > shopRenderStart, 'Shop renderer must remain available');
assert.doesNotMatch(shopRenderSource, /store-package-gem-mark|store-crystal-svg/, 'Diamond package cards must not add a small decorative gem icon');
for (const artworkClass of ['small','basic','light','delight','premium','luxury']) {
  assert.match(shopCssSource, new RegExp('\\.store-crystal-package\\.store-package-' + artworkClass + '\\s*\\{[^}]*background-image\\s*:'), 'Each diamond package must retain its own artwork: ' + artworkClass);
}
assert.match(shopCssSource, /\.store-crystal-package \.store-package-topline\{color:#f4efff\}/, 'All package title text must use the 200-diamond card color');
assert.match(shopCssSource, /\.store-crystal-package \.store-package-diamond-count\{color:#f4efff\}/, 'All package diamond amounts must use the 200-diamond card color');
assert.match(shopCssSource, /\.store-crystal-package \.store-package-bottom>strong\{color:#f2edfb\}/, 'All package prices must use the 200-diamond card color');

const policyFooterCssSource = fs.readFileSync(path.join(root, 'policy-footer.css'), 'utf8');
assert.match(policyFooterCssSource, /\.poyozz-policy-footer/);
assert.match(policyFooterCssSource, /#modal a\[href\*="policy-center"\]/);
assert.match(policyFooterCssSource,/body\.conversation \.poyozz-policy-footer/,'Policy footer must be hidden inside single-chat conversations');
assert.match(policyFooterCssSource,/body\.group-chat-page:not\(:has\(\.group-wizard\)\) \.poyozz-policy-footer/,'Policy footer must be hidden inside group conversations');
assert.match(shellCssSource,/body\.group-chat-page:not\(:has\(\.group-wizard\)\) \.app>header/,'Mobile group chat must hide the global top header');
assert.match(shellCssSource,/body\.group-chat-page:not\(:has\(\.group-wizard\)\) \.mobile-nav/,'Mobile group chat must hide the global bottom navigation');
assert.match(shellCssSource,/\.chat-overlay \{[^}]*background:var\(--bg\)/,'Chat overlays must remain opaque even when chat background is disabled');
const walletUiSource=fs.readFileSync(path.join(root,'wallet-ui.js'),'utf8');
assert.doesNotMatch(walletUiSource,/圖片生成券/,'Voucher balance must be shown only on the photo capture button');
assert.doesNotMatch(storeCssSource,/\.store-package-gem-mark/,'Obsolete per-package gem ornaments must stay removed');
assert.doesNotMatch(html, /<style\b/i, 'Main HTML must not retain inline style blocks after policy footer extraction.');
assert.match(appSource,/items\.splice\(chatListVisibleLimit\)/,'Single and group chats must share a combined ten-room initial list');
assert.match(appSource,/chatListVisibleLimit=10/,'Opening the chat list must reset the first page to ten rooms');
assert.match(appSource,/chatListVisibleLimit\+=10/,'Scrolling the merged list must reveal the next ten rooms');
assert.match(appSource,/Promise\.allSettled\(loads\)/,'Single and group chat list pages must hydrate together');
assert.match(appSource,/!chatSessionListPager\.initialLoaded\|\|!groupPrototype\.groupsLoaded/,'The merged list must wait for both initial pages before showing either chat type');
assert.match(appSource,/const cloudPreview=String\(session\?\.lastMessagePreview\|\|''\)\.trim\(\)/,'Single chat must display compact cloud preview without opening the room');
assert.doesNotMatch(appSource,/點擊載入最近訊息/,'The obsolete click-to-load preview label must stay removed');
assert.doesNotMatch(appSource,/wallet-vouchers|store-package-gem-mark/,'Voucher balance and package gem ornaments must not appear in shared header/shop card markup');
assert.match(chatSessionSyncSource,/lastReadAt:safeLastReadAt/,'Cloud single-chat read state must be bounded by its latest assistant message');

assert.doesNotMatch(shellCssSource, /\.group-chat-entry|\.city-character-bookmark|#memoryCaptureAvatar|\.memory-photo-generating-card|\.memory-photo-unread-hint/,
  'Extracted feature selectors must have one stylesheet owner.');


// Feature-only scripts stay in the static output but are fetched only on first use.
const lazyRuntimeModules = ['phone-modal.js', 'custom-tag-picker.js', 'group-opening-presets.js', 'followed-authors.js', 'author-profile.js', 'comment-renderer.js', 'notifications-screen.js', 'encounter-history.js'];
for (const module of lazyRuntimeModules) {
  assert.ok(expectedFiles.includes(module), 'Lazy runtime module must remain in the deployment allowlist: ' + module);
  assert.doesNotMatch(html, new RegExp(`<script\\b[^>]*\\bsrc="./${module}"`, 'i'),
    'Feature-only module must not be eagerly loaded by index.html: ' + module);
  assert.ok(combinedAppSource.includes(module), 'Feature-only module must have an on-demand loader call: ' + module);
}
assert.match(combinedAppSource, /function loadRuntimeModule\(src\)/,
  'Runtime module loader must be present in the main app script.');
assert.match(combinedAppSource, /runtimeModuleLoadPromises\.has\(src\)/,
  'Concurrent requests for the same feature module must share one load promise.');
assert.match(combinedAppSource, /runtimeModuleLoadPromises\.delete\(src\)/,
  'A failed feature-module load must be retryable.');
assert.match(combinedAppSource, /script\.onload\s*=\s*resolve/,
  'Feature-module loading must resolve only after the script loads.');
assert.match(combinedAppSource, /script\.onerror\s*=/,
  'Feature-module loading must expose a recoverable failure path.');
assert.match(combinedAppSource, /await loadRuntimeModule\(['"]\.\/custom-tag-picker\.js['"]\)/,
  'Custom tag picker must load when its UI is opened.');
assert.match(combinedAppSource, /await loadRuntimeModule\(['"]\.\/group-opening-presets\.js['"]\)/,
  'Group opening presets must load only when the group inspiration action is used.');
for (const module of ['followed-authors.js', 'author-profile.js', 'notifications-screen.js', 'encounter-history.js']) {
  assert.ok(combinedAppSource.includes("loadRuntimeModule('./" + module + "')"),
    'Route-specific module must have an on-demand loader call: ' + module);
}
assert.ok(combinedAppSource.includes("loadRuntimeModule('./comment-renderer.js')"),
  'Comment renderer must load only when character comments are rendered.');

const references = new Set();
const addReference = (value) => {
  if (!value || value.startsWith('data:') || value.startsWith('blob:') || value.startsWith('http:') || value.startsWith('https:')) return;
  const clean = value.split(/[?#]/, 1)[0].trim();
  if (!clean || !/^(?:\.\/|\/)/.test(clean) || !new RegExp('\\.' + assetExtensions + '$', 'i').test(clean)) return;
  references.add(clean);
};

// HTML resource attributes, including responsive image candidates.
for (const tag of html.matchAll(/<[a-z][^>]*>/gi)) {
  for (const attr of tag[0].matchAll(/\b(?:src|href|poster|data-src|data-href)\s*=\s*["']([^"']+)["']/gi)) {
    addReference(attr[1]);
  }
  for (const attr of tag[0].matchAll(/\bsrcset\s*=\s*["']([^"']+)["']/gi)) {
    for (const candidate of attr[1].split(',')) addReference(candidate.trim().split(/\s+/)[0]);
  }
}

// CSS url() references in style blocks and inline style attributes only.
for (const styleBlock of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
  for (const url of styleBlock[1].matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) addReference(url[1]);
}
for (const styleAttr of html.matchAll(/\bstyle\s*=\s*["']([^"']*)["']/gi)) {
  for (const url of styleAttr[1].matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) addReference(url[1]);
}

// CSS url() references in linked external stylesheets.
for (const stylesheet of linkedStylesheets) {
  const css = fs.readFileSync(path.join(outputDir, stylesheet.replace(/^\.\//, '')), 'utf8');
  for (const url of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) addReference(url[1]);
}

// Literal local asset paths in inline and external runtime JavaScript.
const runtimeJs = [
  html,
  fs.readFileSync(path.join(outputDir, 'app.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'wallet-ui.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'chat-keyboard-viewport.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'memory-capture.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'chat-render-lifecycle.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'image-compression.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'signed-url-manager.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'modal-renderer.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'core-utils.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'city-map-clock.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'city-presence.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'city-map.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'character-editor-cloud.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'followed-authors.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'author-profile.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'comment-renderer.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'custom-tag-picker.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'memory-album.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'encounter-scene.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'relationship-status-ui.js'), 'utf8'),
  fs.readFileSync(path.join(outputDir, 'group-opening-presets.js'), 'utf8'),
  adminTablesJs,
];
const localAssetPatterns = [
  new RegExp('"((?:\\.\\/|\\/)[^"\\s?#]+' + assetExtensions + ')"', 'gi'),
  new RegExp("'((?:\\.\\/|\\/)[^'\\s?#]+" + assetExtensions + ")'", 'gi'),
  new RegExp('`((?:\\.\\/|\\/)[^`\\s?#]+' + assetExtensions + ')`', 'gi'),
];
for (const source of runtimeJs) {
  for (const pattern of localAssetPatterns) {
    for (const match of source.matchAll(pattern)) addReference(match[1]);
  }
}

for (const reference of references) {
  const relativePath = reference.replace(/^\.\//, '').replace(/^\//, '');
  const resolved = path.resolve(outputDir, relativePath);
  assert.ok(resolved.startsWith(outputDir + path.sep), 'Runtime reference must not escape the output directory: ' + reference);
  assert.ok(fs.existsSync(resolved) && fs.statSync(resolved).isFile(), 'Local runtime reference is missing from Vercel output: ' + reference);
}

for (const required of ['LOGO_WEBICON.webp', 'LOGO_WEBLOGO.webp', 'encounter-default-scene.webp', 'memory-capture.js', 'chat-render-lifecycle.js', 'image-compression.js', 'signed-url-manager.js', 'modal-renderer.js', 'core-utils.js', 'city-map-clock.js', 'city-presence.js', 'city-map.js', 'character-editor-cloud.js', 'followed-authors.js', 'author-profile.js', 'comment-renderer.js', 'custom-tag-picker.js', 'memory-photo-generation.js', 'memory-album.js', 'encounter-scene.js', 'group-opening-presets.js', 'admin-data-tables.js']) {
  assert.ok(references.has('./' + required) || references.has('/' + required) || html.includes(required) || adminHtml.includes(required),
    'Required runtime asset must remain referenced: ' + required);
}

assert.match(appSource, /function renderHeartbeatTasksPage\(options=\{\}\)/, 'Heartbeat task center renderer must remain available.');
assert.match(appSource, /class="[^"]*heartbeat-daily-preview/, 'Profile must show the Heartbeat Daily preview below check-in.');
assert.match(appSource, /data-action="heartbeat-tasks"/, 'Profile task preview must open the task center.');
assert.match(appSource, /case 'tasks':renderHeartbeatTasksPage\(\);break;/, 'Task center route must be rendered by the main route switch.');
assert.match(appSource, /rpc\('get_heartbeat_task_progress'\)/, 'Task progress must come from the authenticated server RPC.');
assert.match(appSource, /rpc\('claim_heartbeat_task'/, 'Task rewards must be claimed through the server RPC.');
assert.match(appSource, /data-action="heartbeat-claim-task"/, 'Claimable tasks must expose the reward claim action.');
assert.match(appSource, /分享功能尚未開放/, 'Unverified share rewards must remain disabled.');

for (const file of expectedFiles) {
  const bytes = fs.statSync(path.join(outputDir, file)).size;
  console.log('  ' + file + ': ' + bytes + ' bytes / ' + fileBudgets[file] + ' byte budget');
}
console.log(
  'Vercel static output verified: ' + actualFiles.length + ' files, ' +
  references.size + ' local asset references resolved, ' + totalBytes +
  ' bytes total. Individual and total file budgets passed.'
);
