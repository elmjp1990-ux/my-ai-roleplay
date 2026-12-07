import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync("supabase/functions/chat-turn/index.ts", "utf8");
const groupSource = readFileSync("supabase/functions/group-chat-turn/index.ts", "utf8");
const openRouterShared = readFileSync("supabase/functions/_shared/openrouter-chat-completions.ts", "utf8");
const summary = readFileSync("supabase/functions/_shared/story-memory-summary.ts", "utf8");
const memoryContext = readFileSync("supabase/functions/_shared/story-memory-context.ts", "utf8");
const sharedMemoryContext = readFileSync("supabase/functions/_shared/memory-context.ts", "utf8");
const promptContext = readFileSync("supabase/functions/_shared/prompt-context.ts", "utf8");
const migration = readFileSync("supabase/migrations/20261105223613_ai_model_usage_and_memory_summaries.sql", "utf8");
const lengthGuidanceMigration = readFileSync("supabase/migrations/20261203100000_memory_summary_length_is_advisory.sql", "utf8");
const capacityQueueMigration = readFileSync("supabase/migrations/20261203120000_story_memory_capacity_queue.sql", "utf8");
const summaryReadMigration = readFileSync("supabase/migrations/20261110120000_story_phone_state_and_memory_summary_read.sql", "utf8");
const ui = readFileSync("index.html", "utf8") + "\\n" + readFileSync("app.js", "utf8");
const storyEnvelope = readFileSync("supabase/functions/_shared/story-turn-envelope.ts", "utf8");
const initialRelationshipMigration = readFileSync("supabase/migrations/20261202150000_initial_relationship_context_resolution.sql", "utf8");
assert.match(source, /const DEFAULT_OPENROUTER_MODEL = POYOZZ_DEFAULT_CHAT_MODEL/);
assert.match(storyEnvelope, /StoryRelationshipInitializationCandidate/);
assert.match(storyEnvelope, /rawRelationshipInitialization/);
assert.match(source, /initialize_relationship_status/);
assert.doesNotMatch(source, /關係待確認/);
assert.match(source, /sessionPersona\.persona/);
assert.match(initialRelationshipMigration, /'initial_context'/);
assert.match(initialRelationshipMigration, /Only a never-resolved default single state can be initialized/);
assert.match(openRouterShared, /POYOZZ_DEFAULT_CHAT_MODEL = "deepseek\/deepseek-v4-flash-20260423"/);
assert.doesNotMatch(source, /Deno\.env\.get\("OPENROUTER_MODEL"\)/);
assert.match(openRouterShared, /provider: \\{[\\s\\S]{0,120}buildOpenRouterProviderOptions\\(/);
assert.match(source, /processDueStoryMemorySummary\(admin, session, user\.id, openRouterKey, providerResponse\.model \|\| model, providerResponse\.provider\)/);
assert.match(source, /eq\("memory_state", "included"\)/);
assert.match(groupSource, /eq\("memory_state", "included"\)/);
assert.match(groupSource, /buildGroupMemoryContext/);
assert.match(groupSource, /buildPromptVariableValues/);
assert.match(groupSource, /groupMemoryPromptValues\.SUMMARY/);
assert.match(groupSource, /groupMemoryPromptValues\.MEMORY/);
assert.match(groupSource, /groupMemoryRows\.at\(-1\)/);
assert.doesNotMatch(groupSource, /chat_group_memory_summaries[\s\S]{0,700}?\.limit\(1\)/, "group context must read all retained summary batches, not only the latest");
assert.match(source, /recordChatModelUsage\(admin/);
assert.match(source, /buildStoryMemoryContext/);
assert.ok(source.includes('"故事摘要：{SUMMARY}"'));
assert.ok(source.includes("sessionData.summary = memoryContext.summary"));
assert.ok(promptContext.includes("SUMMARY: str(session.summary)"), "the complete summary must bypass the separate 3,000-character pinned-memory cap");
assert.match(sharedMemoryContext, /10,000-character summary budget/);
assert.match(sharedMemoryContext, /MEMORY_CONTEXT_LIMIT = 10_000/);
assert.match(sharedMemoryContext, /promoteUserEdited/);
assert.match(memoryContext, /buildMemoryContext/);
assert.match(source, /summaryResult\.data/);
assert.match(source, /order\("batch_number", \{ ascending: true \}\)/);
assert.match(source, /edgeRuntime\?\.waitUntil/);
assert.doesNotMatch(summary, /const SUMMARY_MODEL/);
assert.match(summary, /conversationModel: string/);
assert.match(summary, /conversationProvider: string/);
assert.match(summary, /model: conversationModel/);
assert.match(summary, /provider: conversationProvider/);
assert.match(summary, /source_turn_ids: sourceTurnIds,[\s\S]{0,120}model: conversationModel,[\s\S]{0,80}provider: conversationProvider/);
assert.match(summary, /const SUMMARY_INTERVAL = 5/);
assert.match(summary, /依語言長度規格撰寫的本批摘要/);
assert.match(summary, /不要重述既有摘要/);
assert.match(ui, /目前還沒有日記產生，再多多聊天對話吧！/);
assert.doesNotMatch(ui, /群組摘要生成未成功/);
assert.doesNotMatch(ui, /SWEET DIARY · GROUP STORY/);
assert.match(ui, /把重要的瞬間，好好收藏/);
assert.match(summary, /依語言長度規格撰寫的本批摘要/);
assert.match(summary, /不要重述既有摘要/);
assert.match(summary, /function normalizeStoryMemorySummaryText/);
assert.match(lengthGuidanceMigration, /DROP CONSTRAINT IF EXISTS ai_model_usage_summary_check/);
assert.match(lengthGuidanceMigration, /CREATE OR REPLACE FUNCTION public.update_story_memory_summary/);
assert.doesNotMatch(lengthGuidanceMigration, /char_length\(v_summary\)|v_other_chars|10000/);
assert.match(summary, /英文摘要建議控制在 60～100 字元/);
assert.match(summary, /日文及韓文摘要建議控制在 30～50 字元/);
assert.match(summary, /此字數僅供撰寫參考，不是輸出限制/);
assert.match(summary, /function normalizeStoryMemorySummaryText/);
assert.match(summary, /return str\(value\)\.replace/);
assert.doesNotMatch(summary, /getSummaryLengthBounds|chars\.slice\(|chars\.length <|length-specific length contract/,
  "summary length must remain prompt guidance, never a persistence or truncation rule");
assert.match(summary, /isValidStoryMemorySummaryText\(existingSummary\)/);
assert.match(summary, /A completed non-empty summary is valid regardless of its character count/);
assert.match(summary, /summary = normalizeStoryMemorySummaryText\(parsed\.summary\)/);
assert.match(summary, /generation_type: "memory_summary"/);
assert.match(summary, /generation_type: "chat_response"/);
assert.match(summary, /prompt_tokens/);
assert.match(summary, /cost_usd/);
assert.match(summary, /accumulatedUsage/);
assert.match(summary, /requestOpenRouterChatCompletion/);
assert.doesNotMatch(summary, /OPENROUTER_URL|fetch\(/, "summary module must not retain a duplicate provider transport");
assert.match(summaryReadMigration, /CREATE OR REPLACE FUNCTION public\.get_story_memory_summary/);
assert.match(summaryReadMigration, /auth\.uid\(\)/);
assert.match(ui, /function loadStoryMemorySummary\(session\)/);
assert.match(ui, /get_story_memory_summaries/);
assert.match(ui, /data-action="edit-story-memory"/);
assert.match(ui, /data-form="story-memory-edit"/);
assert.match(ui, /目前還沒有日記產生，再多多聊天對話吧/);
assert.match(ui, /目前還沒有日記產生，再多多聊天對話吧！/);
assert.match(ui, /update_story_memory_summary/);
assert.doesNotMatch(ui, /AI 劇情回憶摘要 · 第 /);
assert.doesNotMatch(ui, /SWEET DIARY · LONG-TERM MEMORY/);
assert.match(ui, /設為重大記憶/);
assert.match(summaryReadMigration, /latest_completed/);
assert.match(summary, /found\.memory_state === "evicted"/);
assert.match(summary, /apply_story_memory_capacity/);
assert.match(capacityQueueMigration, /batch_number\s*<\s*p_batch_number/);
assert.match(capacityQueueMigration, /important=false/);
assert.match(summary, /apply_group_memory_capacity/);
assert.match(capacityQueueMigration, /memory_state text NOT NULL DEFAULT 'included'/);
assert.match(capacityQueueMigration, /char_length\(summary\)/);
assert.match(capacityQueueMigration, /v_total\s*\+\s*v_needed\s*>\s*10000/);
assert.match(capacityQueueMigration, /get_story_memory_summaries/);
assert.match(capacityQueueMigration, /get_group_memory_summaries/);

// Usage rows with a persisted assistant reply must be written only after that
// message exists; failed or blocked generations intentionally store a null FK.
const assistantInsert = source.indexOf('admin.from("chat_messages").insert(assistantRow)');
const successfulUsageWrite = source.indexOf('await recordUsage(assistantMessageId, "completed")');
assert.ok(assistantInsert >= 0 && successfulUsageWrite > assistantInsert,
  "successful model usage must be recorded after assistant-message persistence");
assert.match(source, /await recordUsage\(null, "failed"\)/,
  "failed or blocked provider generations must still be recorded without an assistant FK");
assert.match(migration, /turn_id uuid references public\.chat_turn_charges\(turn_id\) on delete cascade/);
assert.doesNotMatch(migration, /generation_type = 'chat_response' and turn_id is not null and assistant_message_id is not null/,
  "chat usage rows must allow null assistant IDs for failed or blocked generations");
assert.match(openRouterShared, /buildOpenRouterProviderOptions/);
const language = readFileSync("supabase/functions/_shared/story-summary-language.ts", "utf8");
assert.match(language, /繁體中文（使用繁體字，不得轉為簡體中文；玩家輸入不足以區分字體時/);
assert.match(summary, /摘要必須使用玩家本批對話主要輸入語言及文字系統/);
assert.match(summary, /嚴禁將玩家使用的繁體中文轉成簡體中文/);

const summaryStart = summary.indexOf("async function generateMemorySummary");
const summaryEnd = summary.indexOf("export async function processDueStoryMemorySummary", summaryStart);
assert.ok(summaryStart >= 0 && summaryEnd > summaryStart, "shared summary generation core must exist");
const summaryRequest = summary.slice(summaryStart, summaryEnd);
assert.doesNotMatch(summaryRequest, /max_tokens\s*:/, "summary request must not set a client-side token cap");
assert.match(summaryRequest, /model,/);
assert.match(summaryRequest, /provider,/);
assert.match(summaryRequest, /normalizedProvider\.includes\("inference"\)/);
assert.match(summaryRequest, /disableProviderFallback: true/);
assert.match(summaryRequest, /retrySameProviderOnRateLimit: true/);
assert.match(openRouterShared, /disableProviderFallback\?: boolean/);
assert.match(openRouterShared, /options\.disableProviderFallback/);
assert.match(summaryRequest, /timeoutMs: 45_000/);
assert.match(summaryRequest, /temperature: 0\.2/);
assert.match(summaryRequest, /responseFormat: \{ type: "json_object" \}/);
assert.match(summaryRequest, /normalizeStoryMemorySummaryText/);
assert.match(summaryRequest, /affinity_correction/);
assert.doesNotMatch(summaryRequest, /fetch\(|new AbortController|normalizeAiProviderResult/,
  "memory summary must reuse the shared transport rather than duplicating request and response handling");
assert.equal((summary.match(/generateMemorySummary\(\[/g) || []).length, 2,
  "single and group memory must both call the same summary generation core");
assert.equal((summary.match(/const usage = usageSnapshot\(response\.usage\)/g) || []).length, 1,
  "provider usage normalization must live in the shared summary core");
assert.equal((summary.match(/const priorUsage = usageSnapshot/g) || []).length, 1,
  "retry usage accumulation must live in the shared summary core");
assert.equal((summary.match(/summaryUsageMetadata\(generated\)/g) || []).length, 4,
  "single and group success/failure rows must share usage metadata mapping");
assert.match(source, /requestOpenRouterChatCompletion\(/);
assert.match(groupSource, /requestOpenRouterChatCompletion\(/);
assert.match(groupSource, /scheduleGroupMemorySummary\(admin, groupId, user\.id, apiKey, provider\.model \|\| MODEL, provider\.provider \|\| "deepinfra"\)/);
assert.match(groupSource, /priorUsage\?\.returned_model/);
assert.match(summary, /conversationModel: string/);
assert.match(summary, /conversationProvider: string/);
assert.doesNotMatch(summary, /GROUP_SUMMARY_MODEL|openai\/gpt-oss-20b/);
assert.doesNotMatch(source, /requestStoryGeneration/,
  "single Story must not keep a private provider wrapper beside the shared transport");
assert.doesNotMatch(groupSource, /fetch\(/,
  "group Story must use the shared provider transport, not its own HTTP request");
assert.match(openRouterShared, /provider: \\{[\\s\\S]{0,120}buildOpenRouterProviderOptions\\(/,
  "all chat and summary requests must use the shared approved provider allowlist");

console.log("Dual-model Story chat and five-turn memory-summary contract passed.");
