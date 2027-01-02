import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCatalog } from "./normalize-schema-catalog.mjs";

test("separates POYOZZ, Storage boundary, and Supabase-managed schemas", () => {
  const model = normalizeCatalog({
    tables: [
      { name: "public.characters" },
      { name: "private.audit_helper" },
      { name: "admin_private.memberships" },
      { name: "storage.objects" },
      { name: "auth.users" },
      { name: "mystery.records" },
    ],
  });
  const groups = model.collections.tables;
  assert.deepEqual(groups.poyozz_owned.map(x => x.name), ["public.characters", "private.audit_helper", "admin_private.memberships"]);
  assert.deepEqual(groups.storage_platform_boundary.map(x => x.name), ["storage.objects"]);
  assert.deepEqual(groups.supabase_managed.map(x => x.name), ["auth.users"]);
  assert.equal(groups.other_or_unclassified.length, 1);
  assert.equal(model.unclassified.length, 1);
  assert.equal(model.replayable, false);
  assert.equal(model.policy.emits_sql, false);
});

test("classifies policy and grant schema field variants", () => {
  const model = normalizeCatalog({
    policies: [{ schemaname: "public", tablename: "characters" }, { schemaname: "storage", tablename: "objects" }],
    grants: [{ table_schema: "private", table_name: "audit_logs" }],
  });
  assert.equal(model.collections.policies.poyozz_owned.length, 1);
  assert.equal(model.collections.policies.storage_platform_boundary.length, 1);
  assert.equal(model.collections.grants.poyozz_owned.length, 1);
});

test("does not silently promote unknown schemas into POYOZZ-owned scope", () => {
  const model = normalizeCatalog({ functions: [{ schema_name: "custom_extension", signature: "custom_extension.f()" }] });
  assert.equal(model.collections.functions.other_or_unclassified.length, 1);
  assert.equal(model.unclassified[0].schema, "custom_extension");
});

test("keeps schema-independent platform metadata out of unknown-schema bucket", () => {
  const model = normalizeCatalog({
    extensions: [{ name: "pg_cron" }],
    buckets: [{ id: "avatars", name: "avatars" }],
    event_triggers: [{ evtname: "audit_ddl" }],
    cron_jobs: [{ jobid: 1 }],
    roles: [{ rolname: "service_role" }],
    memberships: [{ role_name: "service_role" }],
    publications: [{ pubname: "supabase_realtime" }],
  });
  for (const kind of Object.keys(model.collections)) {
    assert.equal(model.collections[kind].global_or_schema_independent.length, 1, kind);
    assert.equal(model.collections[kind].other_or_unclassified.length, 0, kind);
  }
  assert.equal(model.unclassified.length, 0);
});

test("keeps schema-scoped ACL metadata attached to its schema", () => {
  const model = normalizeCatalog({
    default_acl: [{ schema_name: "public", defaclobjtype: "r" }],
    schema_acl: [{ schema_name: "private", privilege_type: "USAGE" }],
  });
  assert.equal(model.collections.default_acl.poyozz_owned.length, 1);
  assert.equal(model.collections.schema_acl.poyozz_owned.length, 1);
  assert.equal(model.unclassified.length, 0);
});
