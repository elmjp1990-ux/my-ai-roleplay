import assert from "node:assert/strict";
import fs from "node:fs";

const worker = fs.readFileSync("supabase/functions/proactive-message-worker/index.ts", "utf8");
const config = fs.readFileSync("supabase/config.toml", "utf8");
const queue = fs.readFileSync("supabase/migrations/20261227100000_proactive_message_job_ledger.sql", "utf8");
const claim = fs.readFileSync("supabase/migrations/20261227110000_claim_proactive_message_jobs.sql", "utf8");
const finalize = fs.readFileSync("supabase/migrations/20261227130000_finalize_proactive_message_job.sql", "utf8");

assert.match(worker, /req\.method !== "POST"/, "worker is POST-only");
assert.match(worker, /Authorization"\) !== "Bearer " \+ serviceRoleKey/, "worker validates exact service-role bearer");
assert.match(worker, /claim_proactive_message_jobs/, "worker uses atomic service-only lease claim");
assert.match(worker, /job\.job_kind !== "template" \|\| !job\.template_key/, "unsupported jobs fail closed");
assert.match(worker, /\.eq\("status", "claimed"\)\.select\("id"\)/, "generated write is fenced to claimed status");
assert.match(worker, /POYOZZ_PROACTIVE_SEND_ENABLED.*=== "true"/, "actual sends require explicit opt-in flag");
assert.match(worker, /generated_dry_run/, "default worker path is dry-run generation only");
assert.match(worker, /finalize_proactive_message_job/, "send path delegates to atomic DB finalizer");
assert.match(queue, /unread_proactive_cap/, "queue RPC enforces unread cap");
assert.match(queue, /read_without_player_reply/, "queue RPC suppresses read-without-reply");
assert.match(queue, /archivedAt/, "queue RPC excludes archived sessions");
assert.match(claim, /FOR UPDATE SKIP LOCKED/, "claim RPC serializes concurrent worker claims");
assert.match(finalize, /FOR UPDATE OF s/, "finalizer locks parent session before job");
assert.match(finalize, /message_source\\s*=\\s*'proactive'/, "sent messages are explicitly tagged proactive");
assert.match(config, /\[functions\.proactive-message-worker\][\s\S]*?verify_jwt = false/, "function entry is registered for its own secret auth");
console.log("proactive message worker contract passed");
