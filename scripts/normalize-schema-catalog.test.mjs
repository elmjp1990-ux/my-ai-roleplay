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
