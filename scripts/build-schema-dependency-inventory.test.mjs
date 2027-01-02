import test from "node:test";
import assert from "node:assert/strict";
import { buildDependencyInventory } from "./build-schema-dependency-inventory.mjs";

const owned = (rows) => ({ poyozz_owned: rows });
const model = {
  model_version: 1,
  collections: {
    tables: {
      poyozz_owned: [{ name: "public.characters" }, { name: "public.profiles" }],
      supabase_managed: [{ name: "auth.users" }],
    },
    functions: {
      poyozz_owned: [{ schema_name: "private", proname: "guard_character", signature: "guard_character()" }],
      supabase_managed: [{ schema_name: "auth", proname: "some_platform_fn", signature: "some_platform_fn()" }],
    },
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
  assert.ok(report.nodes.some(n => n.kind === "index"));
  assert.ok(report.nodes.some(n => n.kind === "constraint"));
  assert.ok(report.nodes.some(n => n.kind === "trigger"));
  assert.ok(report.nodes.some(n => n.kind === "policy"));
  assert.ok(report.edges.some(e => e.relation === "trigger_calls_function" && e.depends_on === "function:private.guard_character()"));
  assert.ok(report.edges.some(e => e.relation === "policy_on_table"));
  assert.ok(report.edges.some(e => e.relation === "view_reads_relation"));
  assert.equal(report.replayable, false);
});

test("classifies captured platform FK targets instead of reporting them missing", () => {
  const external = structuredClone(model);
  external.collections.constraints.poyozz_owned.push({ schema_name: "public", table_name: "characters", contype: "f", definition: "FOREIGN KEY (user_id) REFERENCES auth.users(id)" });
  const report = buildDependencyInventory(external);
  assert.ok(report.nodes.some(n => n.id === "table:auth.users" && n.classification === "supabase_managed"));
  assert.equal(report.unresolved.some(x => x.target === "table:auth.users"), false);
});

test("keeps genuinely missing FK targets visible as unresolved", () => {
  const missing = structuredClone(model);
  missing.collections.constraints.poyozz_owned.push({ schema_name: "public", table_name: "characters", contype: "f", definition: "FOREIGN KEY (other_id) REFERENCES missing_schema.missing_table(id)" });
  const report = buildDependencyInventory(missing);
  assert.ok(report.unresolved.some(x => x.target === "table:missing_schema.missing_table"));
});

test("resolves public trigger functions whose catalog signature omits public schema", () => {
  const publicFunction = structuredClone(model);
  publicFunction.collections.functions.poyozz_owned.push({ schema_name: "public", proname: "sync_count", signature: "sync_count()" });
  publicFunction.collections.triggers.poyozz_owned.push({ schema_name: "public", table_name: "characters", function_schema: "public", function_name: "sync_count" });
  const report = buildDependencyInventory(publicFunction);
  assert.ok(report.edges.some(e => e.depends_on === "function:public.sync_count()"));
  assert.equal(report.unresolved.length, 0);
});

test("resolves unqualified FK references by a unique captured relation name", () => {
  const unqualified = structuredClone(model);
  unqualified.collections.tables.poyozz_owned.push({ name: "private.character_private_draft_origins" });
  unqualified.collections.constraints.poyozz_owned.push({
    schema_name: "private",
    table_name: "character_private_draft_origins",
    conname: "character_private_draft_origins_character_id_fkey",
    contype: "f",
    definition: "FOREIGN KEY (character_id) REFERENCES characters(id)",
  });
  const report = buildDependencyInventory(unqualified);
  assert.ok(report.edges.some(e => e.from === "constraint:private.character_private_draft_origins.character_private_draft_origins_character_id_fkey" && e.depends_on === "table:public.characters" && e.confidence === "unique_catalog_name_match"));
  assert.equal(report.unresolved.length, 0);
});

test("keeps ambiguous unqualified FK references unresolved", () => {
  const ambiguous = structuredClone(model);
  ambiguous.collections.tables.poyozz_owned.push({ name: "private.characters" });
  ambiguous.collections.constraints.poyozz_owned.push({
    schema_name: "private",
    table_name: "characters",
    contype: "f",
    definition: "FOREIGN KEY (id) REFERENCES profiles(id)",
  });
  ambiguous.collections.tables.poyozz_owned.push({ name: "private.profiles" });
  const report = buildDependencyInventory(ambiguous);
  assert.ok(report.unresolved.some(x => x.reason.includes("ambiguous")));
});

test("uses catalog view dependencies instead of SQL heuristics when supplied", () => {
  const report = buildDependencyInventory(model, {
    viewDependencies: [{ view_schema: "public", view_name: "public_characters", referenced_schema: "public", referenced_name: "characters", referenced_relkind: "r", deptype: "n" }],
  });
  assert.ok(report.edges.some(e => e.from === "view:public.public_characters" && e.depends_on === "table:public.characters" && e.confidence === "catalog_dependency"));
  assert.equal(report.edges.some(e => e.confidence === "sql_text_heuristic"), false);
});

test("adds sequence ownership and partition dependency edges", () => {
  const report = buildDependencyInventory(model, {
    viewDependencies: [],
    sequenceOwnership: [{ sequence_schema: "public", sequence_name: "characters_id_seq", table_schema: "public", table_name: "characters", column_name: "id", deptype: "i" }],
    partitionRelations: [{ parent_schema: "public", parent_table: "characters", child_schema: "public", child_table: "characters_2027", inhseqno: 1, inhdetachpending: false }],
  });
  assert.ok(report.nodes.some(n => n.id === "sequence:public.characters_id_seq" && n.kind === "sequence"));
  assert.ok(report.edges.some(e => e.relation === "sequence_owned_by_column" && e.column_name === "id"));
  assert.ok(report.edges.some(e => e.relation === "partition_of" && e.depends_on === "table:public.characters"));
});
