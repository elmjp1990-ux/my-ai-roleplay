import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const migrationDir = path.join(root, "supabase", "migrations");
const reportDir = path.join(root, "supabase", "drafts", "schema-baseline-2027-01-02");
const files = fs.readdirSync(migrationDir).filter((name) => name.endsWith(".sql")).sort();
const byVersion = new Map();
const errors = [];
const warnings = [];
const suspicious = [
  { name: "service-role or secret key assignment", pattern: /(?:service_role|secret[_ -]?key)\s*[:=]\s*['"][^'"]{12,}['"]/i },
  { name: "JWT-like token", pattern: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}\b/ },
  { name: "Supabase hosted project URL", pattern: /https:\/\/[a-z0-9]{20,}\.supabase\.co/i },
  { name: "private key header", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];
const expectedTestProjectGuards = new Set(["20261210100000_harden_test_diamond_purchase_request_payload.sql"]);
const meaningfulDriftVersions = new Set([
  "20261015153500", "20261021100000", "20261028170000", "20261031240000",
  "20261107120000", "20261111143000", "20261124160000", "20261124170000",
  "20261126100000", "20261127140000", "20261207110000", "20261212190000",
  "20261215100000", "20270101040000",
]);

for (const name of files) {
  const full = path.join(migrationDir, name);
  const bytes = fs.readFileSync(full);
  let sql;
  try {
    sql = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    errors.push({ file: name, issue: "not valid UTF-8" });
    continue;
  }
  const match = name.match(/^(\d{14})_(.+)\.sql$/);
  if (!match) {
    errors.push({ file: name, issue: "missing 14-digit timestamp prefix" });
    continue;
  }
  const version = match[1];
  if (byVersion.has(version)) errors.push({ file: name, issue: `duplicate version prefix also used by ${byVersion.get(version)}` });
  else byVersion.set(version, name);

  for (const item of suspicious) {
    if (item.name === "Supabase hosted project URL" && expectedTestProjectGuards.has(name)) continue;
    if (item.pattern.test(sql)) warnings.push({ file: name, issue: item.name });
  }
  if (meaningfulDriftVersions.has(version)) warnings.push({ file: name, issue: "known meaningful TEST-ledger SQL drift; excluded from any automatic replay" });
}

const report = {
  generated_at: new Date().toISOString(),
  scope: "static repository inspection only; no database connection or SQL execution",
  migration_files: files.length,
  valid_utf8_and_timestamp_files: files.length - errors.filter((x) => x.issue === "not valid UTF-8" || x.issue === "missing 14-digit timestamp prefix").length,
  unique_version_prefixes: byVersion.size,
  errors,
  warnings,
  expected_test_project_guards: [...expectedTestProjectGuards],
  replay_allowed: false,
  replay_blockers: [
    "Original pre-ledger DDL for public.profiles and public.characters is unrecovered.",
    "The TEST catalog snapshot is metadata, not a complete executable schema dump.",
    "14 meaningful migration SQL drift entries require source split and manual review.",
    "30 repository-only migrations are not automatically part of TEST migration history.",
  ],
};
fs.mkdirSync(reportDir, { recursive: true });
fs.writeFileSync(path.join(reportDir, "static-migration-validation.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (errors.length) process.exitCode = 1;
