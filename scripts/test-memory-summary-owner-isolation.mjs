import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  "supabase/migrations/20261211030000_memory_summary_owner_guard.sql",
  "utf8",
);

function extractFunction(name, nextName) {
  const start = migration.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
  assert.ok(start >= 0, `Missing owner-isolation migration for ${name}`);
  const end = nextName
    ? migration.indexOf(`CREATE OR REPLACE FUNCTION public.${nextName}`, start + 1)
    : migration.indexOf("COMMIT;", start);
  assert.ok(end > start, `Could not isolate function body for ${name}`);
  return migration.slice(start, end);
}

const story = extractFunction("update_story_memory_summary", "update_group_memory_summary");
const group = extractFunction("update_group_memory_summary", null);

const storyOwnerGuard = story.indexOf("IF NOT EXISTS (");
const storyAggregateRead = story.indexOf("SELECT COALESCE(sum(char_length(u.summary))");
assert.ok(storyOwnerGuard >= 0 && storyAggregateRead > storyOwnerGuard,
  "Story owner check must run before reading aggregate summary lengths");
assert.match(story, /s\.id = p_session_id[\s\S]*s\.user_id = v_user_id[\s\S]*s\.chat_mode = 'story'[\s\S]*s\.deleted_at IS NULL/);
assert.match(story, /u\.session_id = p_session_id[\s\S]*u\.user_id = v_user_id/,
  "Story aggregate reads must remain scoped to the authenticated owner");
assert.match(story, /RETURN false;/,
  "Unauthorized Story edits must preserve the existing false return contract");

const groupOwnerGuard = group.indexOf("IF NOT EXISTS (");
const groupAggregateRead = group.indexOf("SELECT COALESCE(sum(char_length(s.summary))");
assert.ok(groupOwnerGuard >= 0 && groupAggregateRead > groupOwnerGuard,
  "Group owner check must run before reading aggregate summary lengths");
assert.match(group, /g\.id = p_group_id[\s\S]*g\.owner_id = v_user_id[\s\S]*g\.deleted_at IS NULL/);
assert.match(group, /JOIN public\.chat_groups g[\s\S]*g\.owner_id = v_user_id/,
  "Group aggregate reads must be scoped to an active group owned by the caller");
assert.match(group, /g\.owner_id = v_user_id[\s\S]*g\.deleted_at IS NULL/,
  "Group update must retain its owner and active-group constraints");

console.log("Story and group memory-summary owner-isolation contracts passed.");
