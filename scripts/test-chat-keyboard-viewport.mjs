import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync("index.html", "utf8");
const frontend = html + "\\n" + fs.readFileSync("app.js", "utf8") + "\\n" + fs.readFileSync("encounter-scene.js", "utf8");
const linkedCss = [...html.matchAll(/<link[^>]+>/gi)]
  .filter(match => /rel=["']stylesheet["']/i.test(match[0]))
  .map(match => match[0].match(/href=["']([^"']+)["']/i)?.[1])
  .filter(Boolean)
  .map(file => fs.readFileSync(file.replace('./', ''), 'utf8')).join('\n')
  // Include CSS deferred until a location/character panel is opened.
  + '\n' + fs.readFileSync('city-location-panel.css', 'utf8');
const encounterScene = fs.readFileSync("encounter-scene.js", "utf8");
const encounterSceneCss = fs.readFileSync("encounter-scene.css", "utf8");
const encounterResponsiveCss = fs.readFileSync("encounter-scene-responsive.css", "utf8");
const encounterHistory = fs.readFileSync("encounter-history.js", "utf8");
const style = linkedCss; // Keyboard viewport stylesheet is linked from index.html after extraction.
const source = fs.readFileSync("chat-keyboard-viewport.js", "utf8");
assert.ok(style, "keyboard viewport CSS must be present");
assert.match(html, /<script src="\.\/chat-keyboard-viewport\.js"><\/script>/,
  "keyboard viewport controller must be loaded from its dedicated runtime module");
assert.doesNotThrow(() => new Function(source), "keyboard viewport controller must parse");

assert.match(style, /body\.conversation main/);
assert.match(style, /body\.group-chat-page main/);
assert.match(encounterResponsiveCss, /top:0!important;bottom:auto!important/);
assert.match(encounterResponsiveCss, /height:78lvh!important/);
assert.match(encounterSceneCss, /composer-bottom-row\{position:sticky/);
assert.match(encounterSceneCss, /composer-icon-button,body\.encounter-mode-active/);
assert.match(encounterResponsiveCss, /bottom:var\(--poyozz-encounter-composer-height,190px\)!important/);
assert.match(encounterResponsiveCss, /bottom:0!important;max-height:calc\(var\(--poyozz-chat-viewport-height,100dvh\) - 72px\)!important/);
assert.match(encounterResponsiveCss, /encounterTypingPulse/);
assert.match(encounterScene, /processEncounterSpriteBackdrop\(existingSprite,halfBodyImage\);\s*\}\s*\}else\{/,
  "The sprite source-change conditional must close before the no-art fallback branch");
assert.match(encounterResponsiveCss, /Canonical Encounter presentation stylesheet/);
assert.doesNotMatch(html, /<style id="encounter-mode-render-conflict-fix">/,
  "Encounter visual overrides must not remain in index.html");
const htmlStyleBlocks=[...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(item=>item[1]).join("\n");
assert.doesNotMatch(htmlStyleBlocks, /encounter-mode-active|encounter-scene/,
  "No Encounter-specific visual selectors may remain in index.html style blocks");
assert.match(encounterScene, /\(r\+g\+b\)\/3>=140&&Math.max\(r,g,b\)-Math.min\(r,g,b\)<=42/);
assert.match(encounterResponsiveCss, /background:transparent!important/);
assert.match(encounterScene, /image\.onerror=\(\)=>\{[\s\S]*?encounter-auto-bg-fallback/,
  "Portrait backdrop processing must gracefully mark cross-origin or canvas failures");
assert.match(frontend, /data-action="encounter-temporary-leave"/);
assert.doesNotMatch(frontend, /data-action="encounter-end-prompt"/);
assert.match(frontend, /data-action="encounter-end-confirm"/);
assert.match(encounterResponsiveCss, /left:50%!important;right:auto!important;transform:translateX\(-50%\)!important/);
assert.doesNotMatch(encounterScene, /\.encounter-character-sprite\{[^}]*right:-2%/);
assert.match(frontend, /function conversationTypingIndicatorHTML/);
assert.match(frontend, /activeTurnInFlight\)\$\('messages'\)\.insertAdjacentHTML\('beforeend',conversationTypingIndicatorHTML\(\)\)/);
assert.match(frontend, /function conversationSuggestionsHTML/);
assert.match(frontend, /latestAssistantSuggestions/);
assert.match(encounterResponsiveCss, /\.encounter-scene \.messages\{/);
assert.match(source, /baselineViewportHeight/);
assert.match(source, /syncKeyboardState/);
assert.match(source, /removeProperty\('--encounter-keyboard-offset'\)/);
assert.match(source, /orientationchange/);
assert.match(source, /window\.visualViewport/);
assert.match(source, /addEventListener\('resize'/);
assert.match(source, /addEventListener\('scroll'/);
assert.match(source, /#messageInput, #groupMessageInput/);
assert.match(source, /ResizeObserver/);
assert.doesNotMatch(source, /scrollIntoView/, "Encounter keyboard focus must not scroll the scene sprite with the composer");

function createHarness({ visualViewport = true, encounter = false } = {}) {
  const listeners = {};
  const viewportListeners = {};
  const variables = {};
  const classes = new Set(encounter ? ["encounter-mode-active"] : []);
  const raf = [];
  const composer = encounter ? { getBoundingClientRect: () => ({ height: 238 }) } : null;
  const viewport = visualViewport ? {
    height: 720,
    offsetTop: 0,
    addEventListener: (name, callback) => { viewportListeners[name] = callback; }
  } : null;
  class ResizeObserver {
    constructor(callback) { this.callback = callback; }
    observe() {}
    disconnect() {}
  }
  const document = {
    documentElement: {
      clientHeight: 800,
      style: {
        setProperty: (name, value) => { variables[name] = value; },
        removeProperty: name => { delete variables[name]; }
      }
    },
    body: { classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value)
    } },
    activeElement: null,
    querySelector: () => composer,
    addEventListener: (name, callback) => { listeners[name] = callback; }
  };
  const window = {
    innerHeight: 800,
    visualViewport: viewport,
    addEventListener: (name, callback) => { listeners["window:" + name] = callback; }
  };
  const context = {
    window, document, Number, Math, ResizeObserver,
    requestAnimationFrame: callback => { raf.push(callback); return raf.length; }
  };
  vm.runInNewContext(source, context);
  const flush = () => { while (raf.length) raf.shift()(); };
  return { listeners, viewportListeners, variables, classes, document, viewport, flush };
}

{
  const h = createHarness();
  assert.equal(h.variables["--poyozz-chat-viewport-height"], "720px");
  assert.equal(h.variables["--encounter-keyboard-offset"], undefined,
    "The shared controller must not set an Encounter keyboard offset; the viewport height is the sole layout source.");
  h.viewport.height = 410;
  h.viewportListeners.resize();
  h.flush();
  assert.equal(h.variables["--poyozz-chat-viewport-height"], "410px",
    "visualViewport resize must shrink single/group chat above the keyboard");
  const input = { matches: selector => selector.includes("#messageInput") };
  h.document.activeElement = input;
  h.listeners.focusin({ target: input });
  assert.ok(h.classes.has("chat-keyboard-open"), "focusing a chat composer with a shrunken viewport must mark keyboard state");
  h.viewport.height = 720;
  h.viewportListeners.resize();
  h.flush();
  assert.ok(!h.classes.has("chat-keyboard-open"),
    "Android back-button keyboard dismissal must clear keyboard state even while the textarea remains focused");
  assert.equal(h.document.activeElement, input, "keyboard dismissal must not require the textarea to blur");
  h.document.activeElement = { matches: () => false };
  h.listeners.focusout();
  h.flush();
  assert.ok(!h.classes.has("chat-keyboard-open"), "leaving the composer must clear keyboard state");
}

{
  const h = createHarness({ encounter: true });
  assert.equal(h.variables["--poyozz-encounter-composer-height"], "238px",
    "encounter composer height must be measured for dialogue clearance");
  h.viewport.height = 390;
  h.viewport.offsetTop = 12;
  h.viewportListeners.resize();
  h.flush();
  assert.equal(h.variables["--poyozz-chat-viewport-height"], "390px");
  assert.equal(h.variables["--poyozz-visual-viewport-top"], "12px");
  const input = {
    matches: selector => selector.includes("#messageInput"),
    scrollIntoView: () => { input.scrolled = true; }
  };
  h.document.activeElement = input;
  h.listeners.focusin({ target: input });
  h.flush();
  assert.ok(h.classes.has("chat-keyboard-open"));
  assert.equal(h.variables["--encounter-keyboard-offset"], undefined,
    "Encounter layout must not use a second keyboard offset after the shared viewport shrinks");
  assert.ok(!input.scrolled, "Encounter focus must leave the character sprite anchored to the scene");
  h.viewport.height = 720;
  h.viewport.offsetTop = 0;
  h.viewportListeners.resize();
  h.flush();
  assert.ok(!h.classes.has("chat-keyboard-open"),
    "Encounter keyboard dismissal must restore the full-height character state without requiring blur");
  assert.equal(h.variables["--poyozz-chat-viewport-height"], "720px");
}

{
  const h = createHarness({ visualViewport: false });
  assert.equal(h.variables["--poyozz-chat-viewport-height"], "800px",
    "browsers without visualViewport must fall back to innerHeight");
}

console.log("Passed: single, group, and encounter chat keyboard viewport behavior.");

assert.match(html, /<link rel="stylesheet" href="\.\/relationship-status\.css">/, "Relationship chip styles must load on direct chat entry without opening a city panel");
const relationshipCss = fs.readFileSync("relationship-status.css", "utf8");
assert.match(relationshipCss, /\.poyozz-affinity-ui\.is-positive\{[^}]*--affinity-bg:linear-gradient/);
assert.match(relationshipCss, /\.poyozz-affinity-ui\.is-negative\{[^}]*--affinity-bg:linear-gradient/);
assert.match(relationshipCss, /\.poyozz-affinity-heart\{/);
assert.match(linkedCss, /#storyRelationshipLabel\{display:inline-flex!important;align-items:center;margin:0!important;padding:0!important;border:0!important;background:transparent!important;box-shadow:none!important\}/);
assert.doesNotMatch(frontend, /character-status-label[^>]*>[\s\S]{0,120}公開中/);
assert.match(encounterResponsiveCss, /chat-heading>\.row\.between\{[\s\S]{0,120}flex-wrap:nowrap!important/);
assert.match(encounterResponsiveCss, /composer-bottom-row\{display:flex!important;align-items:center!important;justify-content:space-between!important/);
assert.match(encounterResponsiveCss, /composer-icon-button,[\s\S]{0,150}visibility:visible!important/);
assert.match(encounterResponsiveCss, /chat-keyboard-open \.encounter-character-sprite\{height:78lvh!important/);
assert.match(encounterResponsiveCss, /composer-bottom-row\{position:sticky!important;bottom:0!important/);
assert.match(encounterResponsiveCss, /encounter-scene-label\{[\s\S]{0,180}width:calc\(5\.5em \+ 30px\)!important/);
assert.match(encounterResponsiveCss, /encounter-identity-stack/);
assert.match(encounterScene, /controlsRow\.insertBefore\(tag,menuButton\|\|null\)/);
assert.match(encounterScene, /stack\.appendChild\(affinityChip\)/);
assert.match(encounterResponsiveCss, /\.chat-heading>\.row\.between>\.row:last-child\{[\s\S]{0,180}position:absolute!important/);
assert.match(encounterResponsiveCss, /encounter-character-sprite[\s\S]{0,220}bottom:0!important/);
assert.match(encounterResponsiveCss, /composer-bottom-row\{[\s\S]{0,120}transform:translateY\(-6px\)!important/);
assert.match(linkedCss, /\.poyozz-affinity-ui\{box-sizing:border-box!important;width:calc\(5\.5em \+ 30px\)!important/);
assert.match(frontend, /chat-identity-copy[\s\S]{0,350}storyRelationshipLabel/);
assert.match(linkedCss, /poyozz-affinity-ui\.story\{padding:3px 4px!important;font-size:10px!important/);
assert.match(encounterHistory, /hasPlayer\.has\(r\.id\)/);
assert.match(encounterHistory, /\.not\('content','ilike','%POYOZZ_ENCOUNTER_DISCOVERY_EVENT%'\)/);
assert.match(encounterHistory, /\.neq\('content','（請接續目前的故事。）'\)/);
assert.match(encounterHistory, /\.select\('session_id'\)/);
assert.match(encounterHistory, /\.eq\('role','user'\)/);
