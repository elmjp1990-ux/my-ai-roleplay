import test from "node:test";
import assert from "node:assert/strict";
import { buildDependencyInventory } from "./build-schema-dependency-inventory.mjs";

const owned = (rows) => ({ poyozz_owned: rows });
const model = {
  model_version: 1,
  collections: {
    tables: owned([{ name: "public.characters", _classification: "poyozz_owned" }, { name: "public.profiles", _classification: "poyozz_owned" }]),
    functions: owned([{ signature: "private.guard_character()", _classification: "poyozz_owned" }]),
    constraints: owned([{ schema_name: "public", table_name: "characters", contype: "f", definition: "FOREIGN KEY (user_id) REFERENCES public.profiles(id)" }]),
    indexes: owned([{ schemaname: "public", tablename: "characters", indexname: "characters_pkey" }]),
    triggers: owned([{ schema_name: "public", table_name: "characters", function_schema: "private", function_name: "guard_character" }]),
    policies: owned([{ schemaname: "public", tablename: "characters", policyname: "characters_read" }]),
    views: owned([{ schemaname: "public", viewname: "public_characters", definition: "SELECT id FROM public.characters JOIN profiles ON true" }]),
  },
};

test("builds dependency edges for FK, index, trigger, policy and view", () => {
  const report = buildDependencyInventory(model);
  assert.ok(report.edges.some(e => e.relation === "foreign_key" && e.depends_on === "table:public.profiles"));
  assert.ok(report.edges.some(e => e.relation === "index_on_table"));
  assert.ok(report.edges.some(e => e.relation === "trigger_calls_function" && e.depends_on === "function:private.guard_character()"));
  assert.ok(report.edges.some(e => e.relation === "policy_on_table"));
  assert.ok(report.edges.some(e => e.relation === "view_reads_relation"));
  assert.equal(report.replayable, false);
});

test("keeps external or missing FK targets visible as unresolved", () => {
  const external = structuredClone(model);
  external.collections.constraints.poyozz_owned.push({ schema_name: "public", table_name: "characters", contype: "f", definition: "FOREIGN KEY (id) REFERENCES auth.users(id)" });
  const report = buildDependencyInventory(external);
  assert.ok(report.unresolved.some(x => x.target === "table:auth.users"));
});
