import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const buildScript = path.join(root, 'scripts/build-vercel-static.mjs');
const baseEnv = { ...process.env };
for (const key of ['VERCEL_ENV', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'ENCOUNTER_SCHEDULE_TEST_MODE']) {
  delete baseEnv[key];
}

function runBuild(overrides = {}) {
  return spawnSync(process.execPath, [buildScript], {
    cwd: root,
    env: { ...baseEnv, ...overrides },
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
}

function assertBuildSucceeds(overrides) {
  const result = runBuild(overrides);
  assert.equal(result.status, 0, result.stderr || result.stdout || 'Vercel static build failed');
  return fs.readFileSync(path.join(root, 'dist/app.js'), 'utf8');
}

try {
  const preview = assertBuildSucceeds({
    VERCEL_ENV: 'preview',
    SUPABASE_URL: 'https://ouyewoagbmtqehbofrje.supabase.co',
    SUPABASE_ANON_KEY: 'preview-publishable-test',
  });
  assert.ok(preview.includes('https://ouyewoagbmtqehbofrje.supabase.co'));
  const previewPurchaseButton = preview.match(/class="store-package-buy"[^>]*>/)?.[0] || '';
  assert.ok(previewPurchaseButton.includes('data-action="test-diamond-package"'));
  assert.ok(!previewPurchaseButton.includes('disabled'));

  const production = assertBuildSucceeds({
    VERCEL_ENV: 'production',
    SUPABASE_URL: 'https://wjlypezpyhyaszqzckmq.supabase.co',
    SUPABASE_ANON_KEY: 'production-publishable-test',
  });
  assert.ok(production.includes('https://wjlypezpyhyaszqzckmq.supabase.co'));
  assert.ok(!production.includes('https://ouyewoagbmtqehbofrje.supabase.co'));
  const productionPurchaseButton = production.match(/class="store-package-buy"[^>]*>/)?.[0] || '';
  assert.ok(!productionPurchaseButton.includes('data-action="test-diamond-package"'));
  assert.ok(productionPurchaseButton.includes('disabled aria-disabled="true"'));

  const wrongProject = runBuild({
    VERCEL_ENV: 'production',
    SUPABASE_URL: 'https://ouyewoagbmtqehbofrje.supabase.co',
    SUPABASE_ANON_KEY: 'wrong-project-test',
  });
  assert.notEqual(wrongProject.status, 0);
  assert.ok((wrongProject.stderr || '').includes('wrong Supabase project'));

  const missingProductionConfig = runBuild({ VERCEL_ENV: 'production' });
  assert.notEqual(missingProductionConfig.status, 0);
  assert.ok((missingProductionConfig.stderr || '').includes('requires SUPABASE_URL and SUPABASE_ANON_KEY'));

  const productionTestMode = runBuild({
    VERCEL_ENV: 'production',
    SUPABASE_URL: 'https://wjlypezpyhyaszqzckmq.supabase.co',
    SUPABASE_ANON_KEY: 'production-publishable-test',
    ENCOUNTER_SCHEDULE_TEST_MODE: 'true',
  });
  assert.notEqual(productionTestMode.status, 0);
  assert.ok((productionTestMode.stderr || '').includes('must not enable ENCOUNTER_SCHEDULE_TEST_MODE'));

  console.log('Vercel runtime environment isolation checks passed.');
} finally {
  const restore = runBuild({ VERCEL_ENV: 'development' });
  assert.equal(restore.status, 0, restore.stderr || restore.stdout || 'Could not restore default local build output');
}
