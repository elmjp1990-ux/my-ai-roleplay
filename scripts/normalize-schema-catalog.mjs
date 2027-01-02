import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(process.cwd(), "supabase/drafts/schema-baseline-2027-01-02");
const APP_SCHEMAS = new Set(["public", "private", "admin_private"]);
const PLATFORM_SCHEMAS = new Set(["auth", "extensions", "realtime", "vault", "graphql", "graphql_public", "supabase_functions", "supabase_migrations"]);
const GLOBAL_KINDS = new Set(["extensions", "buckets", "event_triggers", "cron_jobs", "roles", "memberships", "publications"]);
const schemaOf = (x) => x.schema_name ?? x.schemaname ?? x.table_schema ?? x.routine_schema ?? x.sequence_schema ?? x.nspname ?? (typeof x.name === "string" && x.name.includes(".") ? x.name.split(".")[0] : null);
const classify = (schema) => {
  if (APP_SCHEMAS.has(schema)) return "poyozz_owned";
  if (schema === "storage") return "storage_platform_boundary";
  if (PLATFORM_SCHEMAS.has(schema)) return "supabase_managed";
  return "other_or_unclassified";
};
const read = (file, key) => {
  const data = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  return data[key] ?? [];
};

export function normalizeCatalog(input) {
  const collections = {};
  const unclassified = [];
  for (const [kind, records] of Object.entries(input)) {
    collections[kind] = {
      poyozz_owned: [],
      storage_platform_boundary: [],
      supabase_managed: [],
      global_or_schema_independent: [],
      other_or_unclassified: [],
    };
    for (const record of records) {
      const schema = schemaOf(record);
      const owner = schema === null && GLOBAL_KINDS.has(kind) ? "global_or_schema_independent" : classify(schema);
      collections[kind][owner].push({ ...record, _classification: owner, _schema: schema });
      if (owner === "other_or_unclassified") {
        unclassified.push({ kind, schema, identity: record.signature ?? record.name ?? record.tablename ?? record.table_name ?? record.rolname ?? null });
      }
    }
  }
  return {
    model_version: 1,
    source: { environment: "TEST", project_ref: "ouyewoagbmtqehbofrje", captured_at: "2027-01-02" },
    policy: {
      poyozz_owned_schemas: [...APP_SCHEMAS],
      storage_is_separate_boundary: true,
      supabase_managed_objects_are_not_recreated: true,
      emits_sql: false,
    },
    collections,
    unclassified,
    replayable: false,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const input = {
    tables: read("test-tables-columns.json", "tables"),
    functions: read("test-functions.json", "objects"),
    policies: read("test-policies.json", "objects"),
    triggers: read("test-triggers.json", "objects"),
    indexes: read("test-indexes.json", "objects"),
    constraints: read("test-constraints.json", "objects"),
    table_grants: read("test-grants.json", "objects"),
    routine_grants: read("test-routine-grants.json", "objects"),
    sequences: read("test-sequences.json", "objects"),
    views: read("test-views.json", "objects"),
    buckets: read("test-buckets.json", "objects"),
    event_triggers: read("test-event-triggers.json", "objects"),
    cron_jobs: read("test-cron-commands.json", "objects"),
    extensions: read("test-extensions.json", "extensions"),
    roles: read("test-roles.json", "objects"),
    memberships: read("test-memberships.json", "objects"),
    default_acl: read("test-default-acl.json", "objects"),
    schema_acl: read("test-schema-acl.json", "objects"),
    publications: read("test-publications.json", "objects"),
    types: read("test-types.json", "objects"),
  };
  const model = normalizeCatalog(input);
  const output = path.join(root, "normalized-catalog-model.json");
  fs.writeFileSync(output, JSON.stringify(model, null, 2) + "\n");
  const counts = Object.fromEntries(Object.entries(model.collections).map(([kind, groups]) => [kind, Object.fromEntries(Object.entries(groups).map(([group, rows]) => [group, rows.length]))]));
  console.log(JSON.stringify({ output, counts, unclassified: model.unclassified.length, replayable: model.replayable }, null, 2));
}
