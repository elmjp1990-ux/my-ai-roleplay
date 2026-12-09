import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(path, 'utf8');
const migration = read('supabase/migrations/20261208083536_image_generation_vouchers.sql');
const replay = read('supabase/drafts/replay-image-generation-vouchers.sql');
const edge = read('supabase/functions/memory-album-r2/index.ts');
const app = read('app.js');
const capture = read('memory-photo-capture.js');
const wallet = read('wallet-ui.js');
const workflow = read('.github/workflows/supabase-local-migration-replay.yml');

for (const [path, source] of [
  ['memory-photo-capture.js', capture],
  ['memory-photo-generation.js', read('memory-photo-generation.js')],
  ['wallet-ui.js', wallet],
]) {
  try { new Function(source); }
  catch (error) { throw new Error(path + ' syntax failed: ' + error.message); }
}

assert.ok(migration.includes('image_generation_vouchers integer NOT NULL DEFAULT 0'));
assert.ok(migration.includes("CHECK (image_generation_vouchers >= 0)"));
assert.ok(migration.includes("payment_method IN ('voucher','diamonds')"));
const voucherPriority = migration.indexOf('IF COALESCE(v_wallet.image_generation_vouchers,0)>0');
const diamondFallback = migration.indexOf('IF COALESCE(v_wallet.diamonds,0)<20');
assert.ok(voucherPriority >= 0 && diamondFallback > voucherPriority,
  'Voucher balance must be checked and consumed before diamond fallback');
assert.ok(migration.includes("SET image_generation_vouchers=image_generation_vouchers+1"),
  'Voucher refund must restore one voucher');
assert.ok(migration.includes("SET diamonds=diamonds+20"),
  'Diamond refund path must remain available');
assert.ok(migration.includes('get_my_image_generation_voucher_balance'));
assert.ok(migration.includes('grant_image_generation_vouchers'));
assert.ok(migration.includes('TO service_role'), 'Voucher issuance must remain service-role only');
assert.ok(migration.includes("'payment_method',COALESCE(v_charge->>'payment_method','diamonds')"));
assert.ok(edge.includes('payment_method:queued?.payment_method||"diamonds"'),
  'The Edge Function must return the server-authoritative payment method');
assert.ok(app.includes("'get_my_image_generation_voucher_balance'"));
assert.ok(app.includes('imageGenerationVouchers'));
assert.ok(!wallet.includes('🎟️ 圖片生成券'),
  'Voucher balance must not appear in wallet details; the photo button is its only display location');
assert.ok(!app.includes('wallet-vouchers'),
  'Voucher balance must not appear beside the top-bar diamonds and silver');
assert.ok(capture.includes("'生成　🎟️ 1 / 擁有 '+Math.max(0,Number(voucherCount)||0):'生成　💎 20'"),
  'Photo button must show one voucher icon, the live owned voucher count, or diamond fallback');
assert.ok(capture.includes('有圖片生成券會優先使用圖片生成券，無券時才會消耗鑽石。'));
assert.ok(!capture.includes('已使用 1 張圖片生成券'), 'Do not expose voucher consumption details in player-facing toast');
assert.ok(!capture.includes('🖼️ 🎟️'), 'Show only one voucher icon on the photo button');
assert.ok(replay.includes('voucher was not prioritized'));
assert.ok(replay.includes('voucher refund did not restore the exact resource once'));
assert.ok(replay.includes('diamond fallback failed'));
assert.ok(replay.includes('empty wallet was allowed to generate a photo'));
assert.ok(workflow.includes('20261208083536_image_generation_vouchers.sql'));
assert.ok(workflow.includes('replay-image-generation-vouchers.sql'));

console.log('Image-generation voucher UI, billing, idempotency, and refund contracts passed.');
