import assert from 'node:assert/strict';
import fs from 'node:fs';

const config = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const rules = config.headers ?? [];
const allHeaders = rules.flatMap((rule) => rule.headers ?? []);
const values = new Map(allHeaders.map(({ key, value }) => [String(key).toLowerCase(), String(value)]));

assert.equal(values.get('strict-transport-security'), 'max-age=31536000',
  'All deployed routes must send a one-year HSTS policy');
assert.equal(values.get('x-content-type-options'), 'nosniff',
  'Content type sniffing must remain disabled');
assert.equal(values.get('x-frame-options'), 'DENY',
  'Framing must remain disabled');
assert.equal(values.get('referrer-policy'), 'strict-origin-when-cross-origin',
  'Referrer information must remain restricted');

// Do not set includeSubDomains: the current hostname is under the shared
// vercel.app domain, so that directive could affect unrelated subdomains.
assert.doesNotMatch(values.get('strict-transport-security'), /includeSubDomains/i,
  'Do not apply HSTS includeSubDomains on the shared vercel.app parent domain');

console.log('Vercel security response-header policy passed.');
