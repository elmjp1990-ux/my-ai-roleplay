import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(process.cwd(), "supabase/drafts/schema-baseline-2027-01-02");
const tableId = (schema, name) => `table:${schema}.${name}`;
const functionId = (schema, name, signature) => `function:${schema}.${name}${signature?.slice(signature.indexOf("(")) ?? "()"}`;

export function buildDependencyInventory(model, snapshots = {}) {
  const { viewDependencies, sequenceOwnership = [], partitionRelations = [] } = snapshots;
  const hasExactViewDependencySnapshot = Array.isArray(viewDependencies);
  const nodes = [];
  const edges = [];
  const unresolved = [];
  const tableCollections = model.collections.tables;
  const functionCollections = model.collections.functions;
  const tables = tableCollections.poyozz_owned ?? [];
  const functions = functionCollections.poyozz_owned ?? [];
  const allTables = Object.entries(tableCollections).flatMap(([classification, rows]) =>
    rows.map(row => ({ ...row, classification }))
  );
  const allFunctions = Object.entries(functionCollections).flatMap(([classification, rows]) =>
    rows.map(row => ({ ...row, classification }))
  );
  const tableByName = new Map(allTables.map(t => [t.name, t]));
  const functionByKey = new Map(allFunctions.map(f => [`${f.schema_name}.${f.proname}`, f]));

  for (const table of tables) nodes.push({ id: tableId(...table.name.split(".")), kind: "table", classification: "poyozz_owned" });
  for (const fn of functions) nodes.push({ id: functionId(fn.schema_name, fn.proname, fn.signature), kind: "function", classification: "poyozz_owned" });

  for (const c of model.collections.constraints.poyozz_owned ?? []) {
    const source = tableId(c.schema_name, c.table_name);
    const constraint = `constraint:${c.schema_name}.${c.table_name}.${c.conname}`;
    nodes.push({ id: constraint, kind: "constraint", classification: "poyozz_owned", constraint_type: c.contype });
    edges.push({ from: constraint, depends_on: source, relation: "constraint_on_table", confidence: "catalog_metadata" });
    if (c.contype !== "f") continue;
    const match = c.definition.match(/REFERENCES\s+(?:(\w+)\.)?(\w+)\s*\(/i);
    if (!match) continue;
    const name = match[2];
    const candidates = match[1]
      ? [tableByName.get(`${match[1]}.${name}`)].filter(Boolean)
      : allTables.filter(table => table.name.endsWith(`.${name}`));
    if (candidates.length !== 1) {
      const assumedSchema = match[1] ?? c.schema_name;
      const target = tableId(assumedSchema, name);
      unresolved.push({
        from: source,
        target,
        reason: candidates.length === 0
          ? "foreign-key target is absent from all captured table inventories"
          : "unqualified foreign-key target matches multiple captured tables; search_path resolution is ambiguous",
      });
      continue;
    }
    const targetTable = candidates[0];
    const [schema] = targetTable.name.split(".");
    const target = tableId(schema, name);
    edges.push({ from: constraint, depends_on: target, relation: "foreign_key", confidence: match[1] ? "catalog_definition" : "unique_catalog_name_match" });
    if (targetTable.classification !== "poyozz_owned" && !nodes.some(n => n.id === target)) {
      nodes.push({ id: target, kind: "table", classification: targetTable.classification });
    }
  }

  for (const idx of model.collections.indexes.poyozz_owned ?? []) {
    const id = `index:${idx.schemaname}.${idx.indexname}`;
    nodes.push({ id, kind: "index", classification: "poyozz_owned" });
    edges.push({ from: id, depends_on: tableId(idx.schemaname, idx.tablename), relation: "index_on_table", confidence: "catalog_metadata" });
  }
  for (const trigger of model.collections.triggers.poyozz_owned ?? []) {
    const source = tableId(trigger.schema_name, trigger.table_name);
    const id = `trigger:${trigger.schema_name}.${trigger.table_name}.${trigger.tgname}`;
    nodes.push({ id, kind: "trigger", classification: "poyozz_owned" });
    edges.push({ from: id, depends_on: source, relation: "trigger_on_table", confidence: "catalog_metadata" });
    const matchedFunction = functionByKey.get(`${trigger.function_schema}.${trigger.function_name}`);
    const target = matchedFunction
      ? functionId(matchedFunction.schema_name, matchedFunction.proname, matchedFunction.signature)
      : `function:${trigger.function_schema}.${trigger.function_name}()`;
    edges.push({ from: id, depends_on: target, relation: "trigger_calls_function", confidence: "catalog_metadata" });
    if (matchedFunction && matchedFunction.classification !== "poyozz_owned") {
      if (!nodes.some(n => n.id === target)) nodes.push({ id: target, kind: "function", classification: matchedFunction.classification });
    } else if (!matchedFunction) {
      unresolved.push({ from: source, target, reason: "trigger function is absent from all captured function inventories" });
    }
  }
  for (const policy of model.collections.policies.poyozz_owned ?? []) {
    const id = `policy:${policy.schemaname}.${policy.tablename}.${policy.policyname}`;
    nodes.push({ id, kind: "policy", classification: "poyozz_owned" });
    edges.push({ from: id, depends_on: tableId(policy.schemaname, policy.tablename), relation: "policy_on_table", confidence: "catalog_metadata" });
  }
  const allViews = Object.entries(model.collections.views).flatMap(([classification, rows]) =>
    rows.map(row => ({ ...row, classification }))
  );
  const viewByName = new Map(allViews.map(view => [`${view.schemaname}.${view.viewname}`, view]));
  const addRelationNode = (schema, name, relkind) => {
    const qualified = `${schema}.${name}`;
    if (tableByName.has(qualified)) {
      const row = tableByName.get(qualified);
      const id = tableId(schema, name);
      if (!nodes.some(node => node.id === id)) nodes.push({ id, kind: "table", classification: row.classification });
      return id;
    }
    if (viewByName.has(qualified) || ["v", "m"].includes(relkind)) {
      const row = viewByName.get(qualified);
      const id = `view:${qualified}`;
      if (!nodes.some(node => node.id === id)) nodes.push({ id, kind: "view", classification: row?.classification ?? "other_or_unclassified" });
      return id;
    }
    return `relation:${qualified}`;
  };
  for (const view of model.collections.views.poyozz_owned ?? []) {
    const id = `view:${view.schemaname}.${view.viewname}`;
    nodes.push({ id, kind: "view", classification: "poyozz_owned" });
    if (hasExactViewDependencySnapshot) {
      for (const dependency of viewDependencies.filter(row => row.view_schema === view.schemaname && row.view_name === view.viewname)) {
        const target = addRelationNode(dependency.referenced_schema, dependency.referenced_name, dependency.referenced_relkind);
        edges.push({ from: id, depends_on: target, relation: "view_reads_relation", confidence: "catalog_dependency" });
        if (target.startsWith("relation:")) unresolved.push({ from: id, target, reason: "catalog view dependency target is absent from captured relation inventories" });
      }
    } else {
      const refs = [...view.definition.matchAll(/\b(?:FROM|JOIN)\s+(?:(\w+)\.)?(\w+)/gi)];
      for (const match of refs) {
        const schema = match[1] ?? "public";
        const target = addRelationNode(schema, match[2]);
        edges.push({ from: id, depends_on: target, relation: "view_reads_relation", confidence: "sql_text_heuristic" });
        if (target.startsWith("relation:")) unresolved.push({ from: id, target, reason: "view dependency is not a captured table; may be a view or platform relation" });
      }
    }
  }

  const schemaClassification = schema => ["public", "private", "admin_private"].includes(schema)
    ? "poyozz_owned"
    : schema === "storage" ? "storage_platform_boundary" : "other_or_unclassified";
  for (const sequence of sequenceOwnership) {
    const id = `sequence:${sequence.sequence_schema}.${sequence.sequence_name}`;
    nodes.push({ id, kind: "sequence", classification: schemaClassification(sequence.sequence_schema) });
    edges.push({
      from: id,
      depends_on: tableId(sequence.table_schema, sequence.table_name),
      relation: "sequence_owned_by_column",
      column_name: sequence.column_name,
      confidence: "catalog_dependency",
    });
  }
  for (const partition of partitionRelations) {
    const child = tableId(partition.child_schema, partition.child_table);
    const parent = tableId(partition.parent_schema, partition.parent_table);
    if (!nodes.some(node => node.id === child)) nodes.push({ id: child, kind: "table", classification: schemaClassification(partition.child_schema) });
    if (!nodes.some(node => node.id === parent)) nodes.push({ id: parent, kind: "table", classification: schemaClassification(partition.parent_schema) });
    edges.push({ from: child, depends_on: parent, relation: "partition_of", confidence: "catalog_dependency" });
  }

  const nodeKeys = new Set();
  const dedupedNodes = nodes.filter(node => {
    if (nodeKeys.has(node.id)) return false;
    nodeKeys.add(node.id);
    return true;
  });
  const edgeKeys = new Set();
  const deduped = edges.filter(e => {
    const key = `${e.from}|${e.depends_on}|${e.relation}`;
    if (edgeKeys.has(key)) return false;
    edgeKeys.add(key);
    return true;
  });
  const unresolvedKeys = new Set();
  const dedupedUnresolved = unresolved.filter(item => {
    const key = `${item.from}|${item.target}|${item.reason}`;
    if (unresolvedKeys.has(key)) return false;
    unresolvedKeys.add(key);
    return true;
  });
  return {
    model_version: 1,
    source_model_version: model.model_version,
    purpose: "dependency inventory for review and replay-order planning; not an executable plan",
    counts: { nodes: dedupedNodes.length, edges: deduped.length, unresolved: dedupedUnresolved.length },
    nodes: dedupedNodes,
    edges: deduped,
    unresolved: dedupedUnresolved,
    limitations: [
      "Function-body dependencies are not inferred because text matching is not a reliable PostgreSQL dependency catalog.",
      hasExactViewDependencySnapshot
        ? "View dependencies are sourced from pg_depend/pg_rewrite catalog relationships."
        : "View dependencies are heuristic SQL-text matches and require manual confirmation.",
      "Foreign keys and triggers are resolved against all captured schema classifications; genuinely absent targets remain unresolved.",
      "Indexes, grants, policies and triggers are inventory edges only; no DDL is emitted.",
      "The dependency inventory does not establish a replayable baseline.",
    ],
    replayable: false,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const modelPath = path.join(root, "normalized-catalog-model.json");
  const model = JSON.parse(fs.readFileSync(modelPath, "utf8"));
  const snapshots = {
    viewDependencies: JSON.parse(fs.readFileSync(path.join(root, "test-view-dependencies.json"), "utf8")).objects,
    sequenceOwnership: JSON.parse(fs.readFileSync(path.join(root, "test-sequence-ownership.json"), "utf8")).objects,
    partitionRelations: JSON.parse(fs.readFileSync(path.join(root, "test-partition-relations.json"), "utf8")).objects,
  };
  const report = buildDependencyInventory(model, snapshots);
  const output = path.join(root, "dependency-inventory-report.json");
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ output, ...report.counts, replayable: report.replayable }, null, 2));
}
