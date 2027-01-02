import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(process.cwd(), "supabase/drafts/schema-baseline-2027-01-02");
const OWNED = new Set(["public", "private", "admin_private"]);
const STORAGE = new Set(["storage"]);
const REVIEW_GRANTEES = new Set(["PUBLIC", "anon", "authenticated", "service_role"]);

function readObjects(filename) {
  const payload = JSON.parse(fs.readFileSync(path.join(root, filename), "utf8"));
  if (!Array.isArray(payload.objects)) throw new Error(`${filename} must contain an objects array`);
  return payload.objects;
}

function classifySchema(schema) {
  if (OWNED.has(schema)) return "poyozz_owned";
  if (STORAGE.has(schema)) return "storage_platform_boundary";
  return "other_or_unclassified";
}

export function buildSecurityInventory(input) {
  const { tableGrants, columnGrants = [], routineGrants, schemaAcl, defaultAcl, tableSecurity, policies, functions, functionMetadata = [] } = input;
  const functionMetadataBySignature = new Map(functionMetadata.map(row => [row.signature, row]));
  const isSecurityDefiner = fn => functionMetadataBySignature.get(fn.signature)?.prosecdef ?? /\bSECURITY\s+DEFINER\b/i.test(fn.definition);
  const tablePolicyCounts = new Map();
  for (const policy of policies) {
    const key = `${policy.schemaname}.${policy.tablename}`;
    tablePolicyCounts.set(key, (tablePolicyCounts.get(key) ?? 0) + 1);
  }

  const tables = tableSecurity.map(table => {
    const key = `${table.schema_name}.${table.table_name}`;
    const grants = tableGrants.filter(grant => grant.table_schema === table.schema_name && grant.table_name === table.table_name && REVIEW_GRANTEES.has(grant.grantee));
    return {
      id: key,
      classification: classifySchema(table.schema_name),
      relation_kind: table.relkind,
      reloptions: table.reloptions ?? [],
      rls_enabled: table.rls_enabled,
      force_rls: table.force_rls,
      policy_count: tablePolicyCounts.get(key) ?? 0,
      grants: grants.map(({ grantee, privilege_type, is_grantable }) => ({ grantee, privilege_type, is_grantable })),
    };
  });

  const exposedTables = [];
  const viewGrantReview = [];
  for (const table of tables) {
    const directClientGrants = table.grants.filter(g => ["PUBLIC", "anon", "authenticated"].includes(g.grantee));
    if (!directClientGrants.length) continue;
    if (["v", "m"].includes(table.relation_kind)) {
      viewGrantReview.push({
        view: table.id,
        classification: table.classification,
        security_invoker: table.reloptions.includes("security_invoker=true"),
        reason: "view has direct client grants; verify security_invoker and underlying relation RLS",
        grants: directClientGrants,
      });
      continue;
    }
    if (!["r", "p"].includes(table.relation_kind)) continue;
    if (!table.rls_enabled) {
      exposedTables.push({ table: table.id, classification: table.classification, reason: "PUBLIC/anon/authenticated has direct table grants while RLS is disabled", grants: directClientGrants });
    } else if (table.policy_count === 0) {
      exposedTables.push({ table: table.id, classification: table.classification, reason: "PUBLIC/anon/authenticated has direct table grants but no captured policies; verify intended default-deny behavior and policy capture", grants: directClientGrants });
    }
  }

  const securityDefinerProfiles = functions
    .filter(isSecurityDefiner)
    .map(fn => {
      const metadata = functionMetadataBySignature.get(fn.signature);
      const searchPathConfig = metadata?.proconfig?.find(value => value.startsWith("search_path="));
      const searchPathMatch = fn.definition.match(/\bSET\s+search_path\s+(?:TO|=)\s*([^\n]+)/i);
      const searchPathSetting = searchPathConfig
        ? searchPathConfig.slice("search_path=".length)
        : searchPathMatch?.[1]?.trim() ?? null;
      return {
        schema: fn.schema_name,
        proname: fn.proname,
        signature: fn.signature,
        owner: metadata?.owner ?? null,
        language: metadata?.language ?? null,
        volatility: metadata?.provolatile ?? null,
        parallel_safety: metadata?.proparallel ?? null,
        return_type: metadata?.result_type ?? null,
        search_path_setting: searchPathSetting,
        search_path_is_empty: searchPathSetting !== null && /^['"]{2}$/.test(searchPathSetting),
        uses_auth_uid: /auth\.uid\s*\(/i.test(fn.definition),
        uses_dynamic_sql: /\bEXECUTE\s+(?:format\s*\(|[a-z_])/i.test(fn.definition),
        calls_admin_authorization_helper: /admin_has_my_permission|admin_private\.has_permission/i.test(fn.definition),
      };
    });
  const securityDefinerProfileByKey = new Map(securityDefinerProfiles.map(profile => [
    `${profile.schema}.${profile.proname}${profile.signature.slice(profile.signature.indexOf("("))}`,
    profile,
  ]));
  const routineGrantRows = routineGrants.filter(grant => REVIEW_GRANTEES.has(grant.grantee)).map(grant => {
    const candidates = functions.filter(fn => fn.schema_name === grant.routine_schema && fn.proname === grant.routine_name);
    const securityDefinerCandidates = candidates.filter(isSecurityDefiner);
    const matchingProfiles = securityDefinerCandidates.map(fn => securityDefinerProfileByKey.get(`${fn.schema_name}.${fn.proname}${fn.signature.slice(fn.signature.indexOf("("))}`)).filter(Boolean);
    return {
      routine: `${grant.routine_schema}.${grant.routine_name}`,
      grantee: grant.grantee,
      privilege_type: grant.privilege_type,
      is_grantable: grant.is_grantable,
      matching_function_signatures: candidates.map(fn => fn.signature),
      candidate_count: candidates.length,
      security_definer_candidate_count: securityDefinerCandidates.length,
      security_definer_profiles: matchingProfiles,
      review_required: securityDefinerCandidates.length > 0 && ["PUBLIC", "anon", "authenticated"].includes(grant.grantee),
      exposure_scope: grant.grantee === "PUBLIC" ? "all database roles with schema USAGE" : grant.grantee,
      resolution_note: candidates.length === 0
        ? "no matching function in captured function inventory"
        : candidates.length > 1
          ? "grant metadata is name-level; overload-specific grant resolution requires identity arguments"
          : "matched by schema and routine name",
    };
  });

  const schemaGrants = schemaAcl.map(row => ({
    schema: row.schema_name,
    classification: classifySchema(row.schema_name),
    grantee: row.grantee,
    privilege_type: row.privilege_type,
    is_grantable: row.is_grantable,
  }));
  const defaults = defaultAcl.map(row => ({
    schema: row.schema_name ?? null,
    classification: row.schema_name ? classifySchema(row.schema_name) : "global_or_schema_independent",
    object_type: ({ r: "tables", S: "sequences", f: "functions", T: "types", n: "schemas" })[row.defaclobjtype] ?? "unknown",
    raw_acl: row.acl,
  }));

  const countBy = (rows, keyFn) => Object.fromEntries([...rows.reduce((map, row) => {
    const key = keyFn(row);
    map.set(key, (map.get(key) ?? 0) + 1);
    return map;
  }, new Map())].sort(([a], [b]) => a.localeCompare(b)));

  const policyCountsBySchema = countBy(policies, row => row.schemaname);
  const tableGrantCountsByGrantee = countBy(tableGrants, row => row.grantee);
  const columnGrantCountsByGrantee = countBy(columnGrants, row => row.grantee);
  const routineGrantCountsByGrantee = countBy(routineGrants, row => row.grantee);
  const publicProfileColumnGrants = columnGrants
    .filter(row => row.table_schema === "public" && row.table_name === "profiles" && ["anon", "authenticated"].includes(row.grantee))
    .map(({ column_name, grantee, privilege_type, is_grantable }) => ({ column_name, grantee, privilege_type, is_grantable }));
  const publicProfileColumnsByGrantee = Object.fromEntries(["anon", "authenticated"].map(grantee => [
    grantee,
    [...new Set(publicProfileColumnGrants.filter(row => row.grantee === grantee).map(row => row.column_name))].sort(),
  ]));
  const definerReview = routineGrantRows.filter(row => row.review_required);
  const rlsEnabledNoPolicy = tables
    .filter(table => ["r", "p"].includes(table.relation_kind) && table.rls_enabled && table.policy_count === 0)
    .map(table => ({
      table: table.id,
      classification: table.classification,
      reason: "RLS is enabled with no captured policies; PostgreSQL default-deny behavior should be confirmed as intentional",
    }));
  const appGrantReview = exposedTables.filter(row => row.classification === "poyozz_owned");
  const platformGrantReview = exposedTables.filter(row => row.classification === "storage_platform_boundary");

  return {
    model_version: 1,
    purpose: "security and privilege inventory for manual review; not a security verdict or executable plan",
    counts: {
      tables: tables.length,
      table_grants: tableGrants.length,
      column_grants: columnGrants.length,
      routine_grants: routineGrants.length,
      schema_grants: schemaAcl.length,
      default_acl_entries: defaultAcl.length,
      policies: policies.length,
      direct_client_grant_review_items: appGrantReview.length,
      platform_boundary_grant_review_items: platformGrantReview.length,
      view_grant_review_items: viewGrantReview.length,
      rls_enabled_no_policy_tables: rlsEnabledNoPolicy.length,
      security_definer_functions: securityDefinerProfiles.length,
      security_definer_functions_with_search_path: securityDefinerProfiles.filter(profile => profile.search_path_setting !== null).length,
      security_definer_functions_without_search_path: securityDefinerProfiles.filter(profile => profile.search_path_setting === null).length,
      security_definer_functions_with_empty_search_path: securityDefinerProfiles.filter(profile => profile.search_path_is_empty).length,
      security_definer_functions_with_auth_uid: securityDefinerProfiles.filter(profile => profile.uses_auth_uid).length,
      security_definer_functions_with_dynamic_sql: securityDefinerProfiles.filter(profile => profile.uses_dynamic_sql).length,
      security_definer_execute_review_items: definerReview.length,
    },
    summaries: {
      policies_by_schema: policyCountsBySchema,
      table_grants_by_grantee: tableGrantCountsByGrantee,
      column_grants_by_grantee: columnGrantCountsByGrantee,
      routine_grants_by_grantee: routineGrantCountsByGrantee,
      public_profiles_base_table_columns_by_grantee: publicProfileColumnsByGrantee,
    },
    tables,
    column_grants: columnGrants,
    public_profiles_base_table_column_grants: publicProfileColumnGrants,
    routine_grants: routineGrantRows,
    schema_grants: schemaGrants,
    default_acl: defaults,
    direct_client_grant_review: appGrantReview,
    platform_boundary_grant_review: platformGrantReview,
    view_grant_review: viewGrantReview,
    rls_enabled_no_policy: rlsEnabledNoPolicy,
    security_definer_functions: securityDefinerProfiles,
    security_definer_execute_review: definerReview,
    limitations: [
      "Routine grants are captured at schema/name level; overloaded function grants cannot be assigned to one exact signature without identity-argument metadata.",
      "Default ACL values are preserved as raw catalog ACL strings; they are not expanded into effective privileges.",
      "A table with no captured policy and direct client grants is flagged for review, not automatically declared vulnerable; RLS default-deny semantics and capture completeness must be checked.",
      "The inventory does not evaluate policy expressions, function call chains, role inheritance, ownership bypass, or runtime behavior.",
      "Storage object policies, bucket lifecycle settings, Auth hooks, provider-managed role configuration, and network/Vault side effects require separate review.",
    ],
    replayable: false,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const input = {
    tableGrants: readObjects("test-grants.json"),
    columnGrants: readObjects("test-column-grants.json"),
    routineGrants: readObjects("test-routine-grants.json"),
    schemaAcl: readObjects("test-schema-acl.json"),
    defaultAcl: readObjects("test-default-acl.json"),
    tableSecurity: readObjects("test-table-security.json"),
    policies: readObjects("test-policies.json"),
    functions: readObjects("test-functions.json"),
    functionMetadata: readObjects("test-function-metadata.json"),
  };
  const report = buildSecurityInventory(input);
  const output = path.join(root, "security-inventory-report.json");
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ output, ...report.counts, replayable: report.replayable }, null, 2));
}
