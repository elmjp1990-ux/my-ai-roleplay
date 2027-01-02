import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(process.cwd(), "supabase/drafts/schema-baseline-2027-01-02");
const app = (items) => items.filter(x => x._classification === "poyozz_owned");
const tableId = (schema, name) => \`table:\${schema}.\${name}\`;
const functionId = (signature) => \`function:\${signature}\`;

export function buildDependencyInventory(model) {
  const nodes = [];
  const edges = [];
  const unresolved = [];
  const tables = app(model.collections.tables.poyozz_owned);
  const functions = app(model.collections.functions.poyozz_owned);
  const tableNames = new Set(tables.map(t => t.name));
  const functionNames = new Set(functions.map(f => f.signature));

  for (const table of tables) nodes.push({ id: tableId(...table.name.split(".")), kind: "table", classification: "poyozz_owned" });
  for (const fn of functions) nodes.push({ id: functionId(fn.signature), kind: "function", classification: "poyozz_owned" });

  for (const c of app(model.collections.constraints.poyozz_owned)) {
    const source = tableId(c.schema_name, c.table_name);
    if (c.contype === "f") {
      const match = c.definition.match(/REFERENCES\s+(?:(\w+)\.)?(\w+)\s*\(/i);
      if (match) {
        const target = tableId(match[1] ?? c.schema_name, match[2]);
        edges.push({ from: source, depends_on: target, relation: "foreign_key", confidence: "catalog_definition" });
        if (!tableNames.has(\`\${match[1] ?? c.schema_name}.\${match[2]}\`)) unresolved.push({ from: source, target, reason: "foreign-key target is outside captured POYOZZ-owned table inventory or missing" });
      }
    }
  }

  for (const idx of app(model.collections.indexes.poyozz_owned)) {
    edges.push({ from: \`index:\${idx.schemaname}.\${idx.indexname}\`, depends_on: tableId(idx.schemaname, idx.tablename), relation: "index_on_table", confidence: "catalog_metadata" });
  }
  for (const trigger of app(model.collections.triggers.poyozz_owned)) {
    const source = tableId(trigger.schema_name, trigger.table_name);
    const target = functionId(\`\${trigger.function_schema}.\${trigger.function_name}\`);
    edges.push({ from: source, depends_on: target, relation: "trigger_calls_function", confidence: "catalog_metadata" });
    if (!functionNames.has(\`\${trigger.function_schema}.\${trigger.function_name}\`) && !functions.some(f => f.signature.startsWith(\`\${trigger.function_schema}.\${trigger.function_name}(\`))) {
      unresolved.push({ from: source, target, reason: "trigger function not found in captured POYOZZ function inventory" });
    }
  }
  for (const policy of app(model.collections.policies.poyozz_owned)) {
    edges.push({ from: \`policy:\${policy.schemaname}.\${policy.tablename}.\${policy.policyname}\`, depends_on: tableId(policy.schemaname, policy.tablename), relation: "policy_on_table", confidence: "catalog_metadata" });
  }
  for (const view of app(model.collections.views.poyozz_owned)) {
    const id = \`view:\${view.schemaname}.\${view.viewname}\`;
    nodes.push({ id, kind: "view", classification: "poyozz_owned" });
    const refs = [...view.definition.matchAll(/\b(?:FROM|JOIN)\s+(?:(\w+)\.)?(\w+)/gi)];
    for (const match of refs) {
      const schema = match[1] ?? "public";
      const targetName = \`\${schema}.\${match[2]}\`;
      const target = tableNames.has(targetName) ? tableId(schema, match[2]) : \`relation:\${targetName}\`;
      edges.push({ from: id, depends_on: target, relation: "view_reads_relation", confidence: "sql_text_heuristic" });
      if (!tableNames.has(targetName)) unresolved.push({ from: id, target, reason: "view dependency is not a captured POYOZZ table; may be a view or platform relation" });
    }
  }

  const edgeKeys = new Set();
  const deduped = edges.filter(e => {
    const key = \`\${e.from}|\${e.depends_on}|\${e.relation}\`;
    if (edgeKeys.has(key)) return false;
    edgeKeys.add(key);
    return true;
  });
  return {
    model_version: 1,
    source_model_version: model.model_version,
    purpose: "dependency inventory for review and replay-order planning; not an executable plan",
    counts: { nodes: nodes.length, edges: deduped.length, unresolved: unresolved.length },
    nodes,
    edges: deduped,
    unresolved,
    limitations: [
      "Function-body dependencies are not inferred because text matching is not a reliable PostgreSQL dependency catalog.",
      "View dependencies are heuristic SQL-text matches and require manual confirmation.",
      "Foreign-key targets outside the POYOZZ-owned table inventory are recorded as unresolved platform or external dependencies.",
      "Indexes, grants, policies and triggers are inventory edges only; no DDL is emitted.",
      "The dependency inventory does not establish a replayable baseline.",
    ],
    replayable: false,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const modelPath = path.join(root, "normalized-catalog-model.json");
  const model = JSON.parse(fs.readFileSync(modelPath, "utf8"));
  const report = buildDependencyInventory(model);
  const output = path.join(root, "dependency-inventory-report.json");
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ output, ...report.counts, replayable: report.replayable }, null, 2));
}
