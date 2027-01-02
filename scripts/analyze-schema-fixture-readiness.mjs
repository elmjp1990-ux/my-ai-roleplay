import fs from "node:fs";
import path from "node:path";

const root = path.join(process.cwd(), "supabase/drafts/schema-baseline-2027-01-02");
const read = (file, key) => {
  const value = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  return value[key] ?? [];
};
const tables = read("test-tables-columns.json", "tables");
const functions = read("test-functions.json", "objects");
const policies = read("test-policies.json", "objects");
const triggers = read("test-triggers.json", "objects");
const indexes = read("test-indexes.json", "objects");
const constraints = read("test-constraints.json", "objects");
const grants = read("test-grants.json", "objects");
const routineGrants = read("test-routine-grants.json", "objects");
const sequences = read("test-sequences.json", "objects");
const extensions = read("test-extensions.json", "extensions");
const buckets = read("test-buckets.json", "objects");
const eventTriggers = read("test-event-triggers.json", "objects");
const cron = read("test-cron-commands.json", "objects");
const views = read("test-views.json", "objects");
const bySchema = {};
for (const table of tables) {
  const schema = table.name.split(".")[0];
  bySchema[schema] = (bySchema[schema] ?? 0) + 1;
}
const missingFunctionBodies = functions.filter((x) => typeof x.definition !== "string" || !x.definition.trim());
const missingIndexDefinitions = indexes.filter((x) => typeof x.indexdef !== "string" || !x.indexdef.trim());
const missingConstraintDefinitions = constraints.filter((x) => typeof x.definition !== "string" || !x.definition.trim());
const policyTargetsMissing = policies.filter((x) => !tables.some((t) => t.name === `${x.schemaname}.${x.tablename}`));
const triggerTargetsMissing = triggers.filter((x) => !tables.some((t) => t.name === `${x.schema_name}.${x.table_name}`));
const appSchemas = ["public", "private", "admin_private", "storage"];
const appTableCount = tables.filter((x) => appSchemas.includes(x.name.split(".")[0])).length;
const managedTableCount = tables.length - appTableCount;
const report = {
  generated_at: new Date().toISOString(),
  environment: "TEST",
  project_ref: "ouyewoagbmtqehbofrje",
  purpose: "fixture readiness inventory only; deliberately emits no SQL",
  counts: {
    tables: tables.length,
    app_and_storage_tables: appTableCount,
    platform_managed_or_other_tables: managedTableCount,
    functions: functions.length,
    policies: policies.length,
    triggers: triggers.length,
    indexes: indexes.length,
    constraints: constraints.length,
    table_grants: grants.length,
    routine_grants: routineGrants.length,
    sequences: sequences.length,
    extensions: extensions.length,
    storage_buckets: buckets.length,
    event_triggers: eventTriggers.length,
    cron_jobs: cron.length,
    views: views.length,
  },
  tables_by_schema: bySchema,
  integrity_checks: {
    missing_function_bodies: missingFunctionBodies.length,
    missing_index_definitions: missingIndexDefinitions.length,
    missing_constraint_definitions: missingConstraintDefinitions.length,
    policy_targets_not_in_table_inventory: policyTargetsMissing.length,
    trigger_targets_not_in_table_inventory: triggerTargetsMissing.length,
  },
  replayable: false,
  blockers: [
    "This catalog bundle is metadata, not a canonical schema-only DDL dump.",
    "The original pre-ledger CREATE TABLE sources for public.profiles and public.characters remain unrecovered.",
    "The 14 meaningful migration-ledger drift cases have archived source SQL but do not yet have approved executable source splits.",
    "Provider-managed auth/storage schemas, roles, event triggers, extensions and platform configuration must be separated from app-owned objects.",
    "Storage bucket metadata does not include all object policies and lifecycle configuration.",
    "Cron job commands can reference Vault secrets and Edge Function endpoints; jobs must not be enabled in a disposable replay without safe stubs.",
    "A generated fixture requires a disposable PostgreSQL/Supabase runtime and schema fingerprint verification; no such replay has run yet.",
  ],
  recommended_order: [
    "Establish a disposable PostgreSQL/Supabase platform bootstrap and role allowlist.",
    "Recover or explicitly approve a separately labelled pre-ledger current-state foundation for public.profiles and public.characters.",
    "Generate app-owned schemas, tables, columns, defaults and constraints from normalized catalog data.",
    "Add routines, views, indexes, triggers and RLS policies in dependency order.",
    "Apply schema/table/sequence/routine grants and default ACLs after role creation.",
    "Add Storage policies and bucket configuration with external object storage disabled.",
    "Record extensions and event triggers as prerequisites; do not recreate provider-owned event triggers.",
    "Keep pg_cron jobs disabled and replace network/Vault side effects with test stubs.",
    "Replay in disposable runtime, then compare canonical fingerprints for tables, routines, constraints, indexes, policies, triggers and ACLs.",
  ],
};
fs.writeFileSync(path.join(root, "fixture-readiness-report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (missingFunctionBodies.length || missingIndexDefinitions.length || missingConstraintDefinitions.length || policyTargetsMissing.length || triggerTargetsMissing.length) process.exitCode = 1;
