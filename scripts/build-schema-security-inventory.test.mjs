import test from "node:test";
import assert from "node:assert/strict";
import { buildSecurityInventory } from "./build-schema-security-inventory.mjs";

test("summarizes table security and flags direct client grants without captured policies", () => {
  const report = buildSecurityInventory({
    tableGrants: [
      { table_schema: "public", table_name: "characters", grantee: "authenticated", privilege_type: "SELECT", is_grantable: "NO" },
      { table_schema: "public", table_name: "unsafe_table", grantee: "anon", privilege_type: "SELECT", is_grantable: "NO" },
    ],
    columnGrants: [
      { table_schema: "public", table_name: "profiles", column_name: "id", grantee: "anon", privilege_type: "SELECT", is_grantable: "NO" },
      { table_schema: "public", table_name: "profiles", column_name: "email", grantee: "anon", privilege_type: "SELECT", is_grantable: "NO" },
    ],
    routineGrants: [],
    schemaAcl: [],
    defaultAcl: [],
    tableSecurity: [
      { schema_name: "public", table_name: "characters", relkind: "r", rls_enabled: true, force_rls: false },
      { schema_name: "public", table_name: "unsafe_table", relkind: "r", rls_enabled: false, force_rls: false },
    ],
    policies: [{ schemaname: "public", tablename: "characters" }],
    functions: [],
  });
  assert.equal(report.counts.tables, 2);
  assert.equal(report.direct_client_grant_review.length, 1);
  assert.equal(report.direct_client_grant_review[0].table, "public.unsafe_table");
  assert.equal(report.platform_boundary_grant_review.length, 0);
  assert.equal(report.tables[0].policy_count, 1);
  assert.equal(report.counts.column_grants, 2);
  assert.deepEqual(report.summaries.public_profiles_base_table_columns_by_grantee.anon, ["email", "id"]);
  assert.equal(report.replayable, false);
});

test("flags client EXECUTE grants when a matching SECURITY DEFINER routine exists", () => {
  const report = buildSecurityInventory({
    tableGrants: [],
    routineGrants: [
      { routine_schema: "public", routine_name: "dangerous_rpc", grantee: "authenticated", privilege_type: "EXECUTE", is_grantable: "NO" },
      { routine_schema: "public", routine_name: "safe_rpc", grantee: "anon", privilege_type: "EXECUTE", is_grantable: "NO" },
    ],
    schemaAcl: [{ schema_name: "public", grantee: "authenticated", privilege_type: "USAGE", is_grantable: false }],
    defaultAcl: [{ schema_name: "public", defaclobjtype: "f", acl: "{authenticated=X/postgres}" }],
    tableSecurity: [],
    policies: [],
    functions: [
      { schema_name: "public", proname: "dangerous_rpc", signature: "dangerous_rpc()", definition: "CREATE FUNCTION dangerous_rpc() SECURITY DEFINER" },
      { schema_name: "public", proname: "safe_rpc", signature: "safe_rpc()", definition: "CREATE FUNCTION safe_rpc() SECURITY INVOKER" },
    ],
  });
  assert.equal(report.security_definer_execute_review.length, 1);
  assert.equal(report.security_definer_execute_review[0].routine, "public.dangerous_rpc");
  assert.equal(report.schema_grants.length, 1);
  assert.equal(report.default_acl[0].object_type, "functions");
});

test("keeps overloaded routine grants explicitly ambiguous", () => {
  const report = buildSecurityInventory({
    tableGrants: [],
    routineGrants: [{ routine_schema: "public", routine_name: "lookup", grantee: "authenticated", privilege_type: "EXECUTE", is_grantable: "NO" }],
    schemaAcl: [],
    defaultAcl: [],
    tableSecurity: [],
    policies: [],
    functions: [
      { schema_name: "public", proname: "lookup", signature: "lookup(uuid)", definition: "CREATE FUNCTION lookup(uuid) SECURITY INVOKER" },
      { schema_name: "public", proname: "lookup", signature: "lookup(text)", definition: "CREATE FUNCTION lookup(text) SECURITY INVOKER" },
    ],
  });
  assert.equal(report.routine_grants[0].candidate_count, 2);
  assert.match(report.routine_grants[0].resolution_note, /overload-specific/);
});

test("separates Storage platform grant review from POYOZZ application exposure review", () => {
  const report = buildSecurityInventory({
    tableGrants: [{ table_schema: "storage", table_name: "buckets", grantee: "anon", privilege_type: "SELECT", is_grantable: "NO" }],
    routineGrants: [],
    schemaAcl: [],
    defaultAcl: [],
    tableSecurity: [{ schema_name: "storage", table_name: "buckets", relkind: "r", rls_enabled: true, force_rls: false }],
    policies: [],
    functions: [],
  });
  assert.equal(report.direct_client_grant_review.length, 0);
  assert.equal(report.platform_boundary_grant_review.length, 1);
  assert.equal(report.platform_boundary_grant_review[0].classification, "storage_platform_boundary");
});

test("treats security-invoker views separately from tables because RLS does not apply to views", () => {
  const report = buildSecurityInventory({
    tableGrants: [{ table_schema: "public", table_name: "public_profiles", grantee: "anon", privilege_type: "SELECT", is_grantable: "NO" }],
    routineGrants: [],
    schemaAcl: [],
    defaultAcl: [],
    tableSecurity: [{ schema_name: "public", table_name: "public_profiles", relkind: "v", rls_enabled: false, force_rls: false, reloptions: ["security_invoker=true"] }],
    policies: [],
    functions: [],
  });
  assert.equal(report.direct_client_grant_review.length, 0);
  assert.equal(report.view_grant_review.length, 1);
  assert.equal(report.view_grant_review[0].security_invoker, true);
});

test("includes PUBLIC EXECUTE grants in SECURITY DEFINER review", () => {
  const report = buildSecurityInventory({
    tableGrants: [],
    routineGrants: [{ routine_schema: "public", routine_name: "public_definer", grantee: "PUBLIC", privilege_type: "EXECUTE", is_grantable: "NO" }],
    schemaAcl: [],
    defaultAcl: [],
    tableSecurity: [],
    policies: [],
    functions: [{ schema_name: "public", proname: "public_definer", signature: "public_definer()", definition: "CREATE FUNCTION public_definer() SECURITY DEFINER" }],
  });
  assert.equal(report.security_definer_execute_review.length, 1);
  assert.equal(report.security_definer_execute_review[0].exposure_scope, "all database roles with schema USAGE");
});

test("preserves exact client column grants on the public profiles base table", () => {
  const report = buildSecurityInventory({
    tableGrants: [],
    columnGrants: [
      { table_schema: "public", table_name: "profiles", column_name: "id", grantee: "anon", privilege_type: "SELECT", is_grantable: "NO" },
      { table_schema: "public", table_name: "profiles", column_name: "handle", grantee: "anon", privilege_type: "SELECT", is_grantable: "NO" },
      { table_schema: "public", table_name: "profiles", column_name: "email", grantee: "authenticated", privilege_type: "SELECT", is_grantable: "NO" },
    ],
    routineGrants: [],
    schemaAcl: [],
    defaultAcl: [],
    tableSecurity: [],
    policies: [],
    functions: [],
  });
  assert.deepEqual(report.summaries.public_profiles_base_table_columns_by_grantee.anon, ["handle", "id"]);
  assert.deepEqual(report.summaries.public_profiles_base_table_columns_by_grantee.authenticated, ["email"]);
  assert.equal(report.public_profiles_base_table_column_grants.length, 3);
});

test("reports RLS-enabled tables without policies as a separate default-deny review class", () => {
  const report = buildSecurityInventory({
    tableGrants: [],
    columnGrants: [],
    routineGrants: [],
    schemaAcl: [],
    defaultAcl: [],
    tableSecurity: [{ schema_name: "admin_private", table_name: "audit_logs", relkind: "r", rls_enabled: true, force_rls: true }],
    policies: [],
    functions: [],
  });
  assert.equal(report.counts.rls_enabled_no_policy_tables, 1);
  assert.equal(report.rls_enabled_no_policy[0].classification, "poyozz_owned");
});

test("profiles SECURITY DEFINER search_path and auth signals without asserting safety", () => {
  const report = buildSecurityInventory({
    tableGrants: [],
    columnGrants: [],
    routineGrants: [{ routine_schema: "public", routine_name: "safe_path_rpc", grantee: "authenticated", privilege_type: "EXECUTE", is_grantable: "NO" }],
    schemaAcl: [],
    defaultAcl: [],
    tableSecurity: [],
    policies: [],
    functions: [{
      schema_name: "public",
      proname: "safe_path_rpc",
      signature: "safe_path_rpc(uuid)",
      definition: "CREATE FUNCTION public.safe_path_rpc(uuid) SECURITY DEFINER SET search_path TO '' AS $$ SELECT auth.uid(); $$",
    }],
  });
  assert.equal(report.counts.security_definer_functions, 1);
  assert.equal(report.security_definer_functions[0].search_path_is_empty, true);
  assert.equal(report.security_definer_functions[0].uses_auth_uid, true);
  assert.equal(report.security_definer_execute_review[0].security_definer_profiles.length, 1);
});
