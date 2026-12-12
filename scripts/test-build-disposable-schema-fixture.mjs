import fs from "node:fs";
import assert from "node:assert/strict";
import { buildDisposableSchemaSql } from "./build-disposable-schema-fixture.mjs";

const base = "supabase/drafts/";
const structure = JSON.parse(fs.readFileSync(`${base}current-state-structure.json`, "utf8"));
const routines = JSON.parse(fs.readFileSync(`${base}current-state-routines.json`, "utf8"));
const security = JSON.parse(fs.readFileSync(`${base}current-state-security.json`, "utf8"));
const grants = JSON.parse(fs.readFileSync(`${base}current-state-effective-grants.json`, "utf8"));
const sql = buildDisposableSchemaSql(structure, routines, security, grants);

const saveSchedules = routines.routines.find(
  (routine) => routine.schema === "public" &&
    routine.name === "save_character_schedules" &&
    routine.identity_arguments === "p_character_id uuid, p_schedules jsonb",
);
assert.ok(saveSchedules, "Current-state fixture must include save_character_schedules");
assert.match(saveSchedules.definition, /public\.account_is_active\(\)/,
  "Current-state schedule RPC fixture must retain the account-deletion guard");
assert.match(saveSchedules.definition, /source_type = 'manual'/,
  "Current-state schedule RPC fixture must preserve AI and legacy schedule rows");
assert.doesNotMatch(saveSchedules.definition, /DELETE FROM public\.character_schedules\s+WHERE character_id = p_character_id\s*;/,
  "The stale full-replacement schedule RPC must not re-enter the current-state fixture");

const scheduleEditor = routines.routines.find(
  (routine) => routine.schema === "public" &&
    routine.name === "replace_character_schedules_from_editor" &&
    routine.identity_arguments === "p_character_id uuid, p_rows jsonb",
);
assert.ok(scheduleEditor, "Current-state fixture must include replace_character_schedules_from_editor");
assert.ok(
  scheduleEditor.definition.indexOf("DELETE FROM public.character_schedules s") <
    scheduleEditor.definition.indexOf("INSERT INTO public.character_schedules ("),
  "Schedule editor must delete stale rows before inserting new rows",
);

const scheduleColumns = structure.columns.filter(
  (column) => column.schema === "public" && column.table === "character_schedules",
);
for (const requiredColumn of ["source_type", "variant_key", "variant_weight", "location_description", "scene_description"]) {
  assert.ok(
    scheduleColumns.some((column) => column.name === requiredColumn),
    `Current-state schedule table fixture must include ${requiredColumn}`,
  );
}

assert.match(sql, /GENERATED ALWAYS AS IDENTITY/);
assert.match(sql, /CREATE SEQUENCE IF NOT EXISTS "public"\."messages_sequence_order_seq" AS integer/);
assert.doesNotMatch(sql, /CREATE SEQUENCE IF NOT EXISTS "public"\."chat_turn_events_event_id_seq"/, "identity sequence must be created by its table definition");
assert.match(sql, /MAXVALUE 2147483647/);
assert.match(sql, /CREATE TABLE IF NOT EXISTS "public"\."characters"/);
assert.match(sql, /ALTER TABLE "public"\."characters" ADD CONSTRAINT/);
const chatMessagePk = sql.indexOf('ADD CONSTRAINT "chat_messages_pkey" PRIMARY KEY');
const assistantMessageFk = sql.indexOf('ADD CONSTRAINT "ai_generation_records_assistant_message_id_fkey" FOREIGN KEY');
assert.ok(chatMessagePk >= 0 && assistantMessageFk > chatMessagePk, "referenced primary keys must be created before foreign keys");
assert.match(sql, /CREATE OR REPLACE FUNCTION public\.account_is_active\(\)/);
assert.match(sql, /CREATE TRIGGER/);
assert.match(sql, /CREATE POLICY/);
assert.doesNotMatch(sql, /CREATE EXTENSION/, "the disposable harness uses PostgreSQL core and does not install platform extensions");
assert.doesNotMatch(sql, /CREATE EXTENSION/, "the disposable harness uses PostgreSQL core and does not install platform extensions");
assert.match(sql, /ALTER TABLE "public"\."characters" ENABLE ROW LEVEL SECURITY/);
assert.match(sql, /ALTER SCHEMA "private" OWNER TO/);
assert.match(sql, /GRANT EXECUTE ON FUNCTION/);
assert.match(sql, /ALTER DEFAULT PRIVILEGES/);
assert.doesNotMatch(sql, /ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin"/);
assert.doesNotMatch(sql, /ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_auth_admin"/);
assert.match(sql, /ALTER DEFAULT PRIVILEGES FOR ROLE "postgres"/);

assert.match(sql, /SET check_function_bodies = off/);
assert.match(sql, /SET check_function_bodies = on/);
assert.equal((sql.match(/CREATE TABLE IF NOT EXISTS /g) ?? []).length, 47);
assert.ok(!sql.includes("COPY public."), "fixture must not contain row COPY data");
assert.ok(!sql.includes("\\copy"), "fixture must not contain psql data-copy commands");

console.log("Disposable schema SQL generation checks passed (not a PostgreSQL replay test).");
