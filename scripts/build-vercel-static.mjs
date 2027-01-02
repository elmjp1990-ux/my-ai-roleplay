import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, transform } from 'esbuild';

const root = process.cwd();
const outputDir = path.join(root, 'dist');
const generatedApiDir = path.join(root, 'api', '_generated');

const DEFAULT_TEST_SUPABASE_URL = 'https://ouyewoagbmtqehbofrje.supabase.co';
const DEFAULT_TEST_SUPABASE_ANON_KEY = 'sb_publishable_MyTDqAKNTkK4zo7eap8gZA_ZGozHRMd';
const EXPECTED_PROJECT_REFS = {
  preview: 'ouyewoagbmtqehbofrje',
  production: 'wjlypezpyhyaszqzckmq',
};

function resolveRuntimeEnvironment() {
  const environment = process.env.VERCEL_ENV || 'development';
  const supabaseUrl = process.env.SUPABASE_URL || (environment === 'development' ? DEFAULT_TEST_SUPABASE_URL : '');
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || (environment === 'development' ? DEFAULT_TEST_SUPABASE_ANON_KEY : '');
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Vercel ' + environment + ' build requires SUPABASE_URL and SUPABASE_ANON_KEY.');
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(supabaseUrl);
  } catch {
    throw new Error('SUPABASE_URL must be a valid HTTPS Supabase project URL.');
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('SUPABASE_URL must use HTTPS.');
  }
  const expectedRef = EXPECTED_PROJECT_REFS[environment];
  if (expectedRef && parsedUrl.hostname !== expectedRef + '.supabase.co') {
    throw new Error('Vercel ' + environment + ' build is connected to the wrong Supabase project.');
  }
  if (environment === 'production' && process.env.ENCOUNTER_SCHEDULE_TEST_MODE) {
    throw new Error('Production build must not enable ENCOUNTER_SCHEDULE_TEST_MODE.');
  }
  if (process.env.SUPABASE_SERVICE_ROLE_KEY && supabaseAnonKey === process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_ANON_KEY must never contain the service-role key.');
  }
  return { environment, supabaseUrl, supabaseAnonKey };
}

const runtimeEnvironment = resolveRuntimeEnvironment();

function configureAppRuntime(source) {
  const urlPattern = /const SUPABASE_URL = ['"][^'"]+['"];/g;
  const anonPattern = /const SUPABASE_ANON_KEY = ['"][^'"]+['"];/g;
  if ((source.match(urlPattern) || []).length !== 1 || (source.match(anonPattern) || []).length !== 1) {
    throw new Error('Expected exactly one Supabase URL and publishable key declaration in app.js.');
  }
  let output = source
    .replace(urlPattern, 'const SUPABASE_URL = ' + JSON.stringify(runtimeEnvironment.supabaseUrl) + ';')
    .replace(anonPattern, 'const SUPABASE_ANON_KEY = ' + JSON.stringify(runtimeEnvironment.supabaseAnonKey) + ';');
  const strictMode = "'use strict';";
  if (!output.includes(strictMode)) throw new Error('app.js strict-mode marker was not found.');
  output = output.replace(strictMode, strictMode + '\n  const POYOZZ_RUNTIME_ENV = ' + JSON.stringify(runtimeEnvironment.environment) + ';');
  const testActionAttribute = 'data-action="test-diamond-package"';
  if ((output.match(/data-action="test-diamond-package"/g) || []).length !== 1) {
    throw new Error('Expected exactly one test diamond purchase button.');
  }
  if (runtimeEnvironment.environment === 'production') {
    output = output.replace(testActionAttribute, 'disabled aria-disabled="true" title="正式儲值尚未開放"');
  }
  const handlerMarker = "case 'test-diamond-package': {";
  if ((output.match(/case 'test-diamond-package': \{/g) || []).length !== 1) {
    throw new Error('Expected exactly one test diamond purchase handler.');
  }
  output = output.replace(handlerMarker, handlerMarker + "\n        if (POYOZZ_RUNTIME_ENV === 'production') { toast('正式儲值功能尚未開放。'); break; }");
  return output;
}

// Vercel's function tracer previously left the Supabase shared TypeScript
// handler as a runtime import outside the function bundle. Bundle the complete
// local handler graph into the API directory before Vercel collects functions.
fs.mkdirSync(generatedApiDir, { recursive: true });
const handlerBuild = await build({
  entryPoints: [path.join(root, 'supabase/functions/_shared/encounter-schedule-organizer-handler.ts')],
  outfile: path.join(generatedApiDir, 'encounter-schedule-organizer-handler.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  target: 'node20',
  sourcemap: false,
  metafile: true,
});
const handlerOutput = handlerBuild.metafile.outputs[path.join('api/_generated/encounter-schedule-organizer-handler.mjs')]
  || Object.entries(handlerBuild.metafile.outputs).find(([file]) => file.endsWith('/api/_generated/encounter-schedule-organizer-handler.mjs'))?.[1];
if (!handlerOutput || handlerOutput.imports.some((item) => !item.external)) {
  throw new Error('Encounter schedule handler bundle still contains unresolved local runtime imports');
}
if (!fs.existsSync(path.join(generatedApiDir, 'encounter-schedule-organizer-handler.mjs'))) {
  throw new Error('Encounter schedule handler bundle was not emitted inside api/');
}
// Load the emitted ESM artifact in Node exactly as the Vercel Function will.
// Importing the module is safe: provider/database work starts only when the
// exported request handler is called.
const bundledHandler = await import(pathToFileURL(path.join(generatedApiDir, 'encounter-schedule-organizer-handler.mjs')).href);
if (typeof bundledHandler.handleEncounterScheduleOrganizer !== 'function') {
  throw new Error('Encounter schedule handler bundle failed its runtime export smoke test');
}
// Compile and invoke the actual API route with a synthetic GET request. This
// proves the route + local bundle can be loaded together while exiting before
// auth, database, or provider work; GET must return 405.
const routeSmokePath = path.join(generatedApiDir, 'encounter-schedule-route-smoke.mjs');
await build({
  entryPoints: [path.join(root, 'api/encounter-schedule-organizer.ts')],
  outfile: routeSmokePath,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  target: 'node20',
  sourcemap: false,
});
const routeModule = await import(pathToFileURL(routeSmokePath).href);
if (typeof routeModule.default !== 'function') {
  throw new Error('Encounter schedule API route failed its runtime import smoke test');
}
const smokeResponse = {
  statusCode: 0,
  payload: null,
  setHeader() {},
  status(code) { this.statusCode = code; return this; },
  json(payload) { this.payload = payload; return this; },
};
await routeModule.default({ method: 'GET', headers: {}, url: '/api/encounter-schedule-organizer' }, smokeResponse);
if (smokeResponse.statusCode !== 405 || smokeResponse.payload?.error !== 'method_not_allowed') {
  throw new Error('Encounter schedule API route GET smoke test did not stop safely with 405');
}
fs.rmSync(routeSmokePath, { force: true });

// Explicit deployment allowlist. Keep repository tooling, SQL, drafts, and unused
// source assets in GitHub, but do not publish them as Vercel static files.
const runtimeFiles = [
  'index.html',
  'app.js',
  'index-shell.css',
  'group-chat-list.css',
  'city-character-card.css',
  'memory-photo-states.css',
  'policy-center.html',
  'wallet-ui.js',
  'chat-keyboard-viewport.js',
  'poyozz-ui.css',
  'relationship-status.css',
  'policy-footer.css',
  'memory-album.css',
  'diary-ui.css',
  'wallet-ui.css',
  'store-shop.css',
  'phone-ui.css',
  'group-author-forms.css',
  'group-wizard.css',
  'character-illustration-gallery.css',
  'ai-generated-character-images.css',
  'chat-composer-states.css',
  'city-map-ui.css',
  'city-location-panel.css',
  'chat-layout-shell.css',
  'chat-keyboard-viewport.css',
  'memory-capture.js',
  'chat-render-lifecycle.js',
  'image-compression.js',
  'signed-url-manager.js',
  'character-video.js',
  'modal-renderer.js',
  'phone-modal.js',
  'chat-session-sync.js',
  'chat-session-messages.js',
  'core-utils.js',
  'city-map-clock.js',
  'city-presence.js',
  'city-map.js',
  'character-editor-cloud.js',
  'encounter-history.js',
  'followed-authors.js',
  'list-pagination.js',
  'notifications-screen.js',
  'author-profile.js',
  'comment-renderer.js',
  'custom-tag-picker.js',
  'memory-photo-generation.js',
  'memory-album.js',
  'memory-photo-capture.js',
  'encounter-scene.js',
  'relationship-status-ui.js',
  'encounter-scene.css',
  'encounter-scene-responsive.css',
  'group-opening-presets.js',
  'LOGO_WEBICON.webp',
  'LOGO_WEBLOGO.webp',
  'encounter-default-scene.webp',
];

fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });

for (const relativePath of runtimeFiles) {
  const source = path.join(root, relativePath);
  if (!fs.existsSync(source)) {
    throw new Error('Required Vercel runtime file is missing: ' + relativePath);
  }
  const sourceStat = fs.lstatSync(source);
  if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) {
    throw new Error('Vercel runtime source must be a regular, non-symlink file: ' + relativePath);
  }
  const destination = path.join(outputDir, relativePath);
  if (relativePath === 'index.html') {
    const sourceHtml = fs.readFileSync(source, 'utf8');
    const lowerHtml = sourceHtml.toLowerCase();
    const scriptMatches = [];
    let cursor = 0;
    // Walk actual HTML script elements. Do not regex-scan inside an inline script:
    // its template strings may legitimately contain literal <script> markup.
    while (cursor < sourceHtml.length) {
      const nextOpen = lowerHtml.indexOf('<script', cursor);
      const nextComment = lowerHtml.indexOf('<!--', cursor);
      if (nextOpen < 0) break;
      if (nextComment >= 0 && nextComment < nextOpen) {
        const commentEnd = lowerHtml.indexOf('-->', nextComment + 4);
        cursor = commentEnd < 0 ? sourceHtml.length : commentEnd + 3;
        continue;
      }
      const nameEnd = nextOpen + 7;
      if (/[\w:-]/.test(sourceHtml[nameEnd] || '')) {
        cursor = nameEnd;
        continue;
      }
      const openingEnd = sourceHtml.indexOf('>', nameEnd);
      if (openingEnd < 0) break;
      const closingStart = lowerHtml.indexOf('</script>', openingEnd + 1);
      if (closingStart < 0) break;
      const closingEnd = closingStart + '</script>'.length;
      scriptMatches.push({
        start: nextOpen,
        fullMatch: sourceHtml.slice(nextOpen, closingEnd),
        openingTag: sourceHtml.slice(nextOpen, openingEnd + 1),
        attributes: sourceHtml.slice(nameEnd, openingEnd),
        body: sourceHtml.slice(openingEnd + 1, closingStart),
        closingTag: sourceHtml.slice(closingStart, closingEnd),
      });
      cursor = closingEnd;
    }
    let outputHtml = sourceHtml;
    let inlineScriptSavings = 0;
    // Minify only substantial classic inline scripts. Preserve HTML, readable source,
    // browser globals, and every string literal; skip the rewrite unless bytes decrease.
    for (const match of scriptMatches.reverse()) {
      const { fullMatch, openingTag, attributes, body, closingTag } = match;
      if (body.length < 10_000 || /\bsrc\s*=/i.test(attributes)) continue;
      const scriptType = attributes.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
      if (scriptType && !['text/javascript', 'application/javascript', 'module'].includes(scriptType)) continue;
      try {
        const result = await transform(body, { loader: 'js', minify: true, target: 'es2020' });
        const beforeBytes = Buffer.byteLength(body);
        const afterBytes = Buffer.byteLength(result.code);
        if (afterBytes < beforeBytes) {
          const start = match.start;
          outputHtml = outputHtml.slice(0, start) + openingTag + result.code + closingTag + outputHtml.slice(start + fullMatch.length);
          inlineScriptSavings += beforeBytes - afterBytes;
        }
      } catch (error) {
        console.warn('[HTML inline JS] Kept an inline script unchanged because minification failed: ' + String(error));
      }
    }
    fs.writeFileSync(destination, outputHtml);
    console.log('[HTML inline JS] ' + JSON.stringify({
      scriptBlocks: scriptMatches.length,
      savedBytes: inlineScriptSavings,
      sourceBytes: Buffer.byteLength(sourceHtml),
      outputBytes: Buffer.byteLength(outputHtml),
    }));
  } else if (/\.css$/i.test(relativePath)) {
    // Minify deployed stylesheets at build time; source files remain readable/editable.
    const css = fs.readFileSync(source, 'utf8');
    const minified = await transform(css, { loader: 'css', minify: true });
    fs.writeFileSync(destination, minified.code);
  } else if (/\.js$/i.test(relativePath)) {
    // Preserve this Traditional-Chinese preset catalog as UTF-8: esbuild's JS
    // minifier escapes its long text strings and makes the deployed file larger.
    if (relativePath === 'group-opening-presets.js') {
      fs.copyFileSync(source, destination);
    } else {
      // Minify runtime modules while keeping top-level browser globals intact.
      let js = fs.readFileSync(source, 'utf8');
      if (relativePath === 'app.js') js = configureAppRuntime(js);
      const minified = await transform(js, { loader: 'js', minify: true, target: 'es2020' });
      fs.writeFileSync(destination, minified.code);
    }
  } else {
    fs.copyFileSync(source, destination);
  }
}

// Every local stylesheet linked by index.html must be present in the static output.
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const linkedStylesheets = [...html.matchAll(/<link\b(?=[^>]*\brel=["']stylesheet["'])(?=[^>]*\bhref=["']([^"'?#]+)["'])[^>]*>/gi)]
  .map(match => match[1].replace(/^\.\//, ''));
for (const stylesheet of linkedStylesheets) {
  if (path.isAbsolute(stylesheet) || stylesheet.split(/[\\/]/).includes('..')) {
    throw new Error('Unsafe local stylesheet path in index.html: ' + stylesheet);
  }
  if (!runtimeFiles.includes(stylesheet)) {
    throw new Error('Linked stylesheet is missing from Vercel runtime allowlist: ' + stylesheet);
  }
}

// Report the actual deployed CSS payload, not only editable source sizes.
// This is intentionally observational: it does not rewrite styles or alter cascade order.
const cssMetrics = runtimeFiles
  .filter((relativePath) => /\.css$/i.test(relativePath))
  .map((relativePath) => {
    const source = fs.readFileSync(path.join(root, relativePath));
    const output = fs.readFileSync(path.join(outputDir, relativePath));
    return {
      file: relativePath,
      sourceBytes: source.byteLength,
      minifiedBytes: output.byteLength,
      gzipBytes: gzipSync(output, { level: 9 }).byteLength,
    };
  })
  .sort((a, b) => b.gzipBytes - a.gzipBytes);
const cssTotals = cssMetrics.reduce((totals, item) => ({
  sourceBytes: totals.sourceBytes + item.sourceBytes,
  minifiedBytes: totals.minifiedBytes + item.minifiedBytes,
  gzipBytes: totals.gzipBytes + item.gzipBytes,
}), { sourceBytes: 0, minifiedBytes: 0, gzipBytes: 0 });
console.log('[CSS payload] ' + JSON.stringify({ files: cssMetrics, totals: cssTotals }));

const eagerCssMetrics = cssMetrics.filter(({ file }) => linkedStylesheets.includes(file));
const eagerCssTotals = eagerCssMetrics.reduce((totals, item) => ({
  minifiedBytes: totals.minifiedBytes + item.minifiedBytes,
  gzipBytes: totals.gzipBytes + item.gzipBytes,
}), { minifiedBytes: 0, gzipBytes: 0 });
console.log('[CSS initial payload] ' + JSON.stringify({ files: eagerCssMetrics, totals: eagerCssTotals }));
if (eagerCssTotals.gzipBytes > 34_000) {
  throw new Error('Initial-page CSS gzip payload exceeds the 34 KB budget: ' + eagerCssTotals.gzipBytes + ' bytes.');
}


// Report shipped JavaScript payload after whitespace/syntax minification.
// Identifier names are intentionally preserved because these classic scripts expose globals.
const jsMetrics = runtimeFiles
  .filter((relativePath) => /\.js$/i.test(relativePath))
  .map((relativePath) => {
    const source = fs.readFileSync(path.join(root, relativePath));
    const output = fs.readFileSync(path.join(outputDir, relativePath));
    return {
      file: relativePath,
      sourceBytes: source.byteLength,
      minifiedBytes: output.byteLength,
      gzipBytes: gzipSync(output, { level: 9 }).byteLength,
    };
  })
  .sort((a, b) => b.gzipBytes - a.gzipBytes);
const jsTotals = jsMetrics.reduce((totals, item) => ({
  sourceBytes: totals.sourceBytes + item.sourceBytes,
  minifiedBytes: totals.minifiedBytes + item.minifiedBytes,
  gzipBytes: totals.gzipBytes + item.gzipBytes,
}), { sourceBytes: 0, minifiedBytes: 0, gzipBytes: 0 });
console.log('[JS payload] ' + JSON.stringify({ files: jsMetrics, totals: jsTotals }));

// Conservatively flag selectors whose class names do not occur anywhere in the
// shipped HTML/JS source. This is an audit only; no CSS is removed automatically.
const runtimeSource = runtimeFiles
  .filter((relativePath) => /\.(?:html|js)$/i.test(relativePath))
  .map((relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8'))
  .join('\n');
const possiblyUnusedSelectors = [];
for (const { file } of cssMetrics) {
  const css = fs.readFileSync(path.join(root, file), 'utf8');
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = rulePattern.exec(css))) {
    const selector = match[1].trim();
    if (!selector || selector.startsWith('@') || /^(?:[0-9.]+%\s*,?\s*)+$/.test(selector)) continue;
    const classes = [...selector.matchAll(/\.([_a-zA-Z][\w-]*)/g)].map((item) => item[1]);
    if (classes.length && classes.every((className) => !runtimeSource.includes(className))) {
      possiblyUnusedSelectors.push({ file, selector });
    }
  }
}
console.log('[CSS usage audit] ' + JSON.stringify({
  candidateCount: possiblyUnusedSelectors.length,
  candidates: possiblyUnusedSelectors.slice(0, 100),
  note: 'Candidates only; review dynamic class generation before removal.',
}));

console.log('Prepared Vercel static output with ' + runtimeFiles.length + ' runtime files.');
