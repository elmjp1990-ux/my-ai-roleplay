import fs from "node:fs";
import path from "node:path";

const dir = path.join(
  process.cwd(),
  "supabase",
  "drafts",
  "schema-baseline-2027-01-02",
);

const expectedProjectRef = "ouyewoagbmtqehbofrje";
const specs = {
  "test-functions.json": { array: "objects", required: ["schema_name", "proname", "signature", "definition"] },
  "test-policies.json": { array: "objects", required: ["schemaname", "tablename", "policyname", "permissive", "roles", "cmd"] },
  "test-triggers.json": { array: "objects", required: ["schema_name", "table_name", "tgname", "definition", "tgenabled"] },
  "test-indexes.json": { array: "objects", required: ["schemaname", "tablename", "indexname", "indexdef"] },
  "test-constraints.json": { array: "objects", required: ["schema_name", "table_name", "conname", "contype", "definition", "convalidated"] },
  "test-grants.json": { array: "objects", required: ["table_schema", "table_name", "grantee", "privilege_type", "is_grantable"] },
  "test-column-grants.json": { array: "objects", required: ["table_schema", "table_name", "column_name", "grantee", "privilege_type", "is_grantable"] },
  "test-routine-grants.json": { array: "objects", required: ["routine_schema", "routine_name", "grantee", "privilege_type", "is_grantable"] },
  "test-default-acl.json": { array: "objects", required: ["schema_name", "defaclobjtype", "acl"] },
  "test-schemas.json": { array: "objects", required: ["schema_name", "owner", "acl"] },
  "test-schema-acl.json": { array: "objects", required: ["schema_name", "grantee", "privilege_type", "is_grantable"] },
  "test-sequences.json": { array: "objects", required: ["schemaname", "sequencename", "sequenceowner", "data_type", "start_value", "min_value", "max_value", "increment_by", "cycle"] },
  "test-cron-commands.json": { array: "objects", required: ["jobid", "jobname", "schedule", "command", "active", "database", "username"] },
  "test-buckets.json": { array: "objects", required: ["id", "name", "public", "file_size_limit", "allowed_mime_types"] },
  "test-table-security.json": { array: "objects", required: ["schema_name", "table_name", "relkind", "rls_enabled", "force_rls"] },
  "test-roles.json": { array: "objects", required: ["rolname", "rolsuper", "rolinherit", "rolcreaterole", "rolcreatedb", "rolcanlogin", "rolreplication", "rolbypassrls"] },
  "test-memberships.json": { array: "objects", required: ["granted_role", "member_role", "grantor", "admin_option"] },
  "test-event-triggers.json": { array: "objects", required: ["evtname", "evtevent", "evtenabled", "owner", "function_definition"] },
  "test-publications.json": { array: "objects", required: ["pubname", "puballtables", "pubinsert", "pubupdate", "pubdelete", "pubtruncate"] },
  "test-publication-tables.json": { array: "objects", required: ["pubname", "schemaname", "tablename", "attnames", "rowfilter"] },
  "test-edge-functions.json": { array: "objects", required: ["id", "slug", "name", "status", "version", "created_at", "updated_at", "verify_jwt", "import_map", "source_sha256"] },
  "test-function-metadata.json": { array: "objects", required: ["schema_name", "proname", "signature", "owner", "language", "prokind", "provolatile", "proparallel", "prosecdef", "proleakproof", "proisstrict", "proretset", "result_type", "proconfig", "identity_arguments", "has_argument_defaults"] },
  "test-view-dependencies.json": { array: "objects", required: ["view_schema", "view_name", "referenced_schema", "referenced_name", "referenced_relkind", "deptype"] },
  "test-sequence-ownership.json": { array: "objects", required: ["sequence_schema", "sequence_name", "table_schema", "table_name", "column_name", "deptype"] },
  "test-partition-relations.json": { array: "objects", required: ["parent_schema", "parent_table", "child_schema", "child_table", "inhseqno", "inhdetachpending"] },
  "test-views.json": { array: "objects", required: ["schemaname", "viewname", "definition"] },
  "test-extensions.json": { array: "extensions", required: ["name", "default_version", "installed_version"] },
  "test-types.json": { array: "objects", required: [] },
  "test-namespace-comments.json": { array: "objects", required: ["schema_name","owner","comment"] },
  "test-object-comments.json": { array: "objects", required: ["schema_name","object_name","object_kind","subobject_id","subobject_name","comment"] },
  "test-routine-dependencies.json": { array: "objects", required: ["routine_schema","routine_signature","deptype","referenced_catalog","refobjid","refobjsubid","referenced_object"] },
  "test-relation-ownership.json": { array: "objects", required: ["schema_name","relname","relkind","owner","relpersistence","relispartition","tablespace","reloptions","relrowsecurity","relforcerowsecurity","relreplident"] },
  "test-relation-attributes.json": { array: "objects", required: ["schema_name","relname","attnum","attname","data_type","attnotnull","atthasdef","default_expression","attidentity","attgenerated","attstorage","attcompression","collation","attstattarget","attislocal","attinhcount","attacl"] },
  "test-casts.json": { array: "objects", required: ["source_schema","source_type","target_schema","target_type","castcontext","castmethod","cast_function"] },
  "test-operators.json": { array: "objects", required: ["schema_name","oprname","oprkind","left_type","right_type","result_type","implementation","commutator","negator","owner"] },
  "test-domains.json": { array: "objects", required: ["schema_name","typname","base_type","typnotnull","typdefault","constraint_definition","conname"] },
  "test-enum-labels.json": { array: "objects", required: ["schema_name","typname","enumsortorder","enumlabel"] },
  "test-types-complete.json": { array: "objects", required: ["schema_name","typname","typtype","typcategory","base_type","typnotnull","typdefault","relation_type","collation","owner"] },
};

const errors = [];
const warnings = [];
const checked = [];
const count = (value) => Array.isArray(value) ? value.length : 0;

for (const [file, spec] of Object.entries(specs)) {
  const fullPath = path.join(dir, file);
  if (!fs.existsSync(fullPath)) {
    errors.push({ file, issue: "required snapshot file is missing" });
    continue;
  }

  let snapshot;
  try {
    snapshot = JSON.parse(fs.readFileSync(fullPath, "utf8"));
  } catch (error) {
    errors.push({ file, issue: `invalid JSON: ${error.message}` });
    continue;
  }

  if (snapshot.environment !== "TEST") errors.push({ file, issue: "environment must be TEST" });
  if (snapshot.project_ref !== expectedProjectRef) errors.push({ file, issue: "project_ref does not match the approved TEST snapshot" });
  if (snapshot.captured_at !== "2027-01-02") errors.push({ file, issue: "capture date must be 2027-01-02" });
  if (!Array.isArray(snapshot[spec.array])) {
    errors.push({ file, issue: `expected top-level array: ${spec.array}` });
    continue;
  }

  const records = snapshot[spec.array];
  records.forEach((record, index) => {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      errors.push({ file, index, issue: "record must be an object" });
      return;
    }
    for (const key of spec.required) {
      if (!(key in record)) errors.push({ file, index, issue: `missing required field: ${key}` });
      else if (["definition", "indexdef", "command", "name", "schema_name", "tablename", "table_name", "proname", "signature"].includes(key) && typeof record[key] === "string" && !record[key].trim()) errors.push({ file, index, issue: `empty required field: ${key}` });
    }
  });

  checked.push({ file, records: count(records) });
}

const productionEdgeFile = "production-edge-functions.json";
const productionEdgePath = path.join(dir, productionEdgeFile);
if (!fs.existsSync(productionEdgePath)) {
  errors.push({ file: productionEdgeFile, issue: "required PRODUCTION function inventory is missing" });
} else {
  try {
    const snapshot = JSON.parse(fs.readFileSync(productionEdgePath, "utf8"));
    if (snapshot.environment !== "PRODUCTION") errors.push({ file: productionEdgeFile, issue: "environment must be PRODUCTION" });
    if (snapshot.project_ref !== "wjlypezpyhyaszqzckmq") errors.push({ file: productionEdgeFile, issue: "project_ref does not match the approved PRODUCTION project" });
    if (snapshot.captured_at !== "2027-01-02") errors.push({ file: productionEdgeFile, issue: "capture date must be 2027-01-02" });
    if (!Array.isArray(snapshot.objects)) errors.push({ file: productionEdgeFile, issue: "expected top-level objects array" });
    else {
      snapshot.objects.forEach((fn, index) => {
        for (const key of ["id", "slug", "name", "status", "version", "created_at", "updated_at", "verify_jwt", "import_map", "source_sha256"]) {
          if (!(key in fn)) errors.push({ file: productionEdgeFile, index, issue: `missing required field: ${key}` });
        }
      });
      checked.push({ file: productionEdgeFile, records: snapshot.objects.length, environment: "PRODUCTION" });
    }
  } catch (error) {
    errors.push({ file: productionEdgeFile, issue: `invalid JSON: ${error.message}` });
  }
}

const tableFile = "test-tables-columns.json";
const tablePath = path.join(dir, tableFile);
if (!fs.existsSync(tablePath)) errors.push({ file: tableFile, issue: "required snapshot file is missing" });
if (fs.existsSync(tablePath)) {
  try {
    const snapshot = JSON.parse(fs.readFileSync(tablePath, "utf8"));
    if (snapshot.environment !== "TEST" || snapshot.project_ref !== expectedProjectRef) {
      errors.push({ file: tableFile, issue: "environment/project_ref mismatch" });
    }
    if (!Array.isArray(snapshot.tables)) {
      errors.push({ file: tableFile, issue: "expected top-level tables array" });
    } else {
      snapshot.tables.forEach((table, index) => {
        if (!table || typeof table !== "object" || typeof table.name !== "string" || !Array.isArray(table.columns)) {
          errors.push({ file: tableFile, index, issue: "table requires name and columns array" });
          return;
        }
        table.columns.forEach((column, columnIndex) => {
          if (!column || typeof column.name !== "string" || typeof column.data_type !== "string") {
            errors.push({ file: tableFile, index, columnIndex, issue: "column requires name and data_type" });
          }
        });
      });
      checked.push({ file: tableFile, records: snapshot.tables.length });
    }
  } catch (error) {
    errors.push({ file: tableFile, issue: `invalid JSON: ${error.message}` });
  }
}

const report = {
  generated_at: new Date().toISOString(),
  scope: "snapshot contract and metadata-shape validation only; no SQL generation, database connection, or replay",
  expected_environment: "TEST",
  expected_project_ref: expectedProjectRef,
  files_expected: Object.keys(specs).length + 2,
  files_checked: checked.length,
  checked,
  errors,
  warnings,
  fixture_generation_allowed: false,
  blockers: [
    "Snapshot contract validation does not establish complete DDL coverage or dependency ordering.",
    "The original pre-ledger DDL for public.profiles and public.characters remains unrecovered.",
    "14 meaningful TEST-ledger SQL drift entries still require reviewed source splits.",
    "Storage policies/lifecycle, Auth hooks, extension prerequisites, role provisioning and platform-managed objects need explicit fixture treatment.",
    "The existing fixture generator consumes a different legacy JSON schema and must not be used with these files without an adapter and replay tests.",
  ],
};

fs.writeFileSync(path.join(dir, "snapshot-contract-validation.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (errors.length) process.exitCode = 1;
