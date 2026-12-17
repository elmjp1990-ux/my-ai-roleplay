import { withSupabase } from "npm:@supabase/server@1";
import {
  APPROVED_OPENROUTER_PROVIDERS,
  buildOpenRouterProviderOptions,
} from "../_shared/openrouter-provider-policy.ts";
import {
  buildCharacterProfileMessages,
  CHARACTER_PROFILE_MODEL,
  validateCharacterAiProfile,
  validateCharacterProfileSourcePayload,
  type CharacterProfileSourcePayload,
} from "../_shared/character-profile-organization.ts";
import { recordAiGenerationDiagnostic, updateAiGenerationDiagnostic } from "../_shared/ai-generation-diagnostics.ts";
import { findPrivateContextLeak } from "../_shared/private-context-guard.ts";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_BATCH = 1;
const REQUEST_TIMEOUT_MS = 90_000;
const MAX_PROVIDER_RESPONSE_BYTES = 64 * 1024;

type WorkItem = {
  character_id: string;
  author_id: string;
  source_hash: string;
  lease_token: string;
  lease_generation: number;
  lease_expires_at: string;
  source_payload: CharacterProfileSourcePayload;
};

const safeCode = (value: unknown, fallback: string): string => {
  if (value && typeof value === "object" && "message" in value) {
    const message = (value as { message?: unknown }).message;
    if (typeof message === "string" && /^[a-zA-Z0-9:_-]{1,80}$/.test(message)) return message;
  }
  const raw = value && typeof value === "object" && "code" in value
    ? (value as { code?: unknown }).code
    : value && typeof value === "object" && "name" in value
    ? (value as { name?: unknown }).name
    : value;
  return typeof raw === "string"
    ? raw.replace(/[^a-zA-Z0-9:_-]/g, "").slice(0, 80) || fallback
    : fallback;
};

type ProfileUsageMetadata = {
  model: string;
  provider: string;
  requestId: string | null;
  usage: Record<string, unknown>;
  rawOutputText?: string | null;
  rawResponseBody?: string | null;
  refusalText?: string | null;
  httpStatus?: number | null;
  finishReason?: string | null;
  responseContentType?: string | null;
  responseBodyLength?: number | null;
  responseParsed?: boolean | null;
  providerAttempts?: Array<Record<string, unknown>>;
  requestTrace?: Array<Record<string, unknown>>;
};

type GeneratedProfile = ProfileUsageMetadata & {
  profile: Record<string, unknown>;
};

class ProfileGenerationError extends Error {
  metadata: ProfileUsageMetadata;
  constructor(code: string, metadata: ProfileUsageMetadata) {
    super(code);
    this.name = "ProfileGenerationError";
    this.metadata = metadata;
  }
}

function profileFailureStage(error: unknown): string {
  const code = safeCode(error, "profile_generation_failed");
  if (code === "provider_outcome_unknown" && error instanceof ProfileGenerationError &&
      error.metadata.httpStatus != null) return "provider_response";
  if (code === "provider_request_timeout" || code === "provider_outcome_unknown") return "provider_request";
  if (code === "provider_fallback_exhausted" || code === "provider_response_too_large" ||
      code.startsWith("openrouter_http_") || code.startsWith("provider_")) return "provider_response";
  if (code === "model_content_missing" || code === "model_json_invalid") return "output_parsing";
  if (code.startsWith("profile_schema_invalid_")) return "output_validation";
  if (code === "profile_persistence_failed_after_generation") return "profile_persistence";
  if (code.startsWith("source_") || code === "source_payload_invalid") return "source_validation";
  if (code.includes("author") || code.includes("claimed_job")) return "job_validation";
  return "worker_validation";
}

async function readBoundedResponseText(response: Response): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > MAX_PROVIDER_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new Error("provider_response_too_large");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PROVIDER_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error("provider_response_too_large");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function completeProfileWithRetry(
  supabase: any,
  item: WorkItem,
  profile: Record<string, unknown>,
): Promise<string> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { data, error } = await supabase.rpc(
        "complete_character_profile_organization_job",
        {
          p_character_id: item.character_id,
          p_lease_token: item.lease_token,
          p_lease_generation: item.lease_generation,
          p_source_hash: item.source_hash,
          p_profile: profile,
        },
      );
      if (error) throw error;
      return String(data ?? "");
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  console.error("character_profile_persistence_retry_exhausted", {
    code: safeCode(lastError, "profile_persistence_failed"),
  });
  throw new Error("profile_persistence_failed_after_generation");
}

async function generateProfile(
  item: WorkItem,
  apiKey: string,
  onTrace?: (trace: Array<Record<string, unknown>>) => Promise<void>,
): Promise<GeneratedProfile> {
  const messages = buildCharacterProfileMessages(item.source_payload);
  const providerAttempts: Array<Record<string, unknown>> = [];
  const requestTrace: Array<Record<string, unknown>> = [];
  const trace = async (stage: string, provider: string, details: Record<string, unknown> = {}) => {
    requestTrace.push({ stage, provider, at: new Date().toISOString(), ...details });
    if (requestTrace.length > 20) requestTrace.shift();
    await onTrace?.(requestTrace);
  };
  for (const provider of APPROVED_OPENROUTER_PROVIDERS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      let response: Response;
      const requestStartedAt = Date.now();
      await trace("request_dispatched", provider);
      try {
        response = await fetch(OPENROUTER_URL, {
          method: "POST",
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://poyozz.com",
            "X-Title": "POYOZZ Character Profile Organization",
          },
          body: JSON.stringify({
            model: CHARACTER_PROFILE_MODEL,
            messages,
            response_format: { type: "json_object" },
            temperature: 0.2,
            // Pin each attempt to one approved non-training provider. The
            // application controls failover; OpenRouter fallback stays off.
            provider: buildOpenRouterProviderOptions(provider),
          }),
        });
      } catch (error) {
        // A network/timeout failure has an ambiguous billing outcome. Do not
        // send the same private character source to another provider.
        const code = error instanceof Error && error.name === "AbortError"
          ? "provider_request_timeout"
          : "provider_outcome_unknown";
        await trace("fetch_failed", provider, {
          error_name: error instanceof Error ? error.name.slice(0, 80) : "unknown",
          elapsed_ms: Date.now() - requestStartedAt,
        });
        throw new ProfileGenerationError(code, {
          model: CHARACTER_PROFILE_MODEL,
          provider,
          requestId: null,
          usage: {},
          requestTrace,
        });
      }

      await trace("response_received", provider, {
        http_status: response.status,
        request_id: response.headers.get("x-request-id"),
        content_type: response.headers.get("content-type"),
        elapsed_ms: Date.now() - requestStartedAt,
      });

      // A rate-limit response is an explicit non-generation failure and may
      // safely use the next approved provider once. Generic 5xx responses are
      // treated as ambiguous and are not retried.
      if (response.status === 429 && provider === APPROVED_OPENROUTER_PROVIDERS[0]) {
        providerAttempts.push({ provider, outcome: "retryable_provider_error", error_code: "http_429", http_status: 429, request_id: response.headers.get("x-request-id") });
        await response.body?.cancel();
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status >= 500) {
          throw new ProfileGenerationError("provider_outcome_unknown", {
            model: CHARACTER_PROFILE_MODEL,
            provider,
            requestId: response.headers.get("x-request-id"),
            usage: {},
            httpStatus: response.status,
            responseContentType: response.headers.get("content-type") || "",
            requestTrace,
          });
        }
        throw new ProfileGenerationError("openrouter_http_" + response.status, {
          model: CHARACTER_PROFILE_MODEL,
          provider,
          requestId: response.headers.get("x-request-id"),
          usage: {},
          httpStatus: response.status,
          requestTrace,
        });
      }

      let result: any;
      let responseText = "";
      try {
        responseText = await readBoundedResponseText(response);
        await trace("body_received", provider, { body_length: responseText.length });
        result = JSON.parse(responseText);
        await trace("response_parsed", provider);
      } catch (error) {
        if (error instanceof Error && error.message === "provider_response_too_large") {
          throw new ProfileGenerationError("provider_response_too_large", {
            model: CHARACTER_PROFILE_MODEL,
            provider,
            requestId: response.headers.get("x-request-id"),
            usage: {},
            httpStatus: response.status,
            responseContentType: response.headers.get("content-type") || "",
            requestTrace,
          });
        }
        throw new ProfileGenerationError("provider_outcome_unknown", {
          model: CHARACTER_PROFILE_MODEL,
          provider,
          requestId: response.headers.get("x-request-id"),
          usage: {},
          httpStatus: response.status,
          responseContentType: response.headers.get("content-type") || "",
          responseBodyLength: responseText.length,
          responseParsed: false,
          rawResponseBody: responseText || null,
          requestTrace,
        });
      }

      const errorCode = typeof result?.error?.code === "string"
        ? result.error.code.toLowerCase().replace(/[\s-]+/g, "_")
        : "";
      const isExplicitOverload = [
        "engine_overloaded",
        "upstream_overloaded",
        "upstream_unavailable",
        "provider_overloaded",
        "capacity_exceeded",
        "rate_limit",
        "temporarily_unavailable",
        "upstream_busy",
      ].some((code) => errorCode.includes(code));
      if (isExplicitOverload && provider === APPROVED_OPENROUTER_PROVIDERS[0]) {
        await response.body?.cancel();
        continue;
      }
      if (result?.error != null) {
        throw new ProfileGenerationError("provider_" + safeCode(result.error, "generation_failed"), {
          model: CHARACTER_PROFILE_MODEL,
          provider,
          requestId: response.headers.get("x-request-id") ||
            (typeof result?.id === "string" ? result.id : null),
          usage: result?.usage && typeof result.usage === "object" && !Array.isArray(result.usage)
            ? result.usage as Record<string, unknown>
            : {},
          rawOutputText: typeof result?.choices?.[0]?.message?.content === "string" ? result.choices[0].message.content : null,
          rawResponseBody: responseText,
          refusalText: typeof result?.choices?.[0]?.message?.refusal === "string" ? result.choices[0].message.refusal : null,
          httpStatus: response.status,
          finishReason: typeof result?.choices?.[0]?.finish_reason === "string" ? result.choices[0].finish_reason : null,
          responseContentType: response.headers.get("content-type") || "",
          responseBodyLength: responseText.length,
          responseParsed: true,
          requestTrace,
        });
      }

      const usage = result?.usage && typeof result.usage === "object" && !Array.isArray(result.usage)
        ? result.usage as Record<string, unknown>
        : {};
      const responseProvider = typeof result?.provider === "string" ? result.provider : provider;
      const requestIdValue = response.headers.get("x-request-id") ||
        (typeof result?.id === "string" ? result.id : null);
      const content = result?.choices?.[0]?.message?.content;
      const metadata: ProfileUsageMetadata = {
        model: CHARACTER_PROFILE_MODEL,
        provider: responseProvider.slice(0, 100),
        requestId: typeof requestIdValue === "string" &&
          /^[A-Za-z0-9._:-]{1,128}$/.test(requestIdValue) ? requestIdValue : null,
        usage,
        rawOutputText: typeof content === "string" ? content : null,
        rawResponseBody: responseText,
        refusalText: typeof result?.choices?.[0]?.message?.refusal === "string" ? result.choices[0].message.refusal : null,
        httpStatus: response.status,
        finishReason: typeof result?.choices?.[0]?.finish_reason === "string" ? result.choices[0].finish_reason : null,
        responseContentType: response.headers.get("content-type") || "",
        responseBodyLength: responseText.length,
        responseParsed: true,
        providerAttempts,
        requestTrace,
      };
      if (typeof content !== "string" || !content.trim()) {
        throw new ProfileGenerationError("model_content_missing", metadata);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        throw new ProfileGenerationError("model_json_invalid", metadata);
      }
      // Normalize the one harmless legacy alias emitted by some models:
      // phone_content items may include both the canonical `body` and a
      // duplicate `content` field. Remove only that known duplicate before
      // strict schema validation; all other unexpected keys remain rejected.
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const profileRecord = parsed as Record<string, unknown>;
        const initialRoleplay = profileRecord.initial_roleplay;
        if (initialRoleplay && typeof initialRoleplay === "object" && !Array.isArray(initialRoleplay)) {
          const roleplayRecord = initialRoleplay as Record<string, unknown>;
          if (Array.isArray(roleplayRecord.phone_content)) {
            roleplayRecord.phone_content = roleplayRecord.phone_content.map((phoneItem) => {
              if (!phoneItem || typeof phoneItem !== "object" || Array.isArray(phoneItem)) return phoneItem;
              const phoneRecord = { ...(phoneItem as Record<string, unknown>) };
              delete phoneRecord.content;
              return phoneRecord;
            });
          }
        }
      }
      const validation = validateCharacterAiProfile(parsed, item.source_payload);
      if (!validation.ok) {
        throw new ProfileGenerationError("profile_schema_invalid_" + validation.errors[0], metadata);
      }
      // Initial roleplay material is player-visible. The organizer sees creator-private
      // source data for the private Profile, so screen this public bundle against every
      // private source value before it can be persisted or returned to the author.
      const privateSourceValues: string[] = [];
      const collectPrivateStrings = (value: unknown): void => {
        if (typeof value === "string") {
          if (value.trim()) privateSourceValues.push(value.trim());
        } else if (Array.isArray(value)) {
          for (const item of value) collectPrivateStrings(item);
        } else if (value && typeof value === "object") {
          for (const item of Object.values(value as Record<string, unknown>)) collectPrivateStrings(item);
        }
      };
      for (const [key, value] of Object.entries(item.source_payload)) {
        if (key.startsWith("character_private_info.")) collectPrivateStrings(value);
      }
      const phoneSettingsSource = item.source_payload["characters.phone_settings"];
      if (phoneSettingsSource && typeof phoneSettingsSource === "object" && !Array.isArray(phoneSettingsSource)) {
        const phoneSettingsRecord = phoneSettingsSource as Record<string, unknown>;
        const phoneRows = Array.isArray(phoneSettingsRecord.noticePrompts) ? phoneSettingsRecord.noticePrompts
          : Array.isArray(phoneSettingsRecord.notices) ? phoneSettingsRecord.notices : [];
        for (const phoneRow of phoneRows) {
          if (typeof phoneRow === "string") {
            const separator = phoneRow.indexOf("|");
            if (separator >= 0) collectPrivateStrings(phoneRow.slice(separator + 1));
            continue;
          }
          if (!phoneRow || typeof phoneRow !== "object" || Array.isArray(phoneRow)) continue;
          const phoneRowRecord = phoneRow as Record<string, unknown>;
          for (const instructionKey of ["instruction", "author_instruction", "authorInstruction", "private_instruction", "prompt"]) {
            collectPrivateStrings(phoneRowRecord[instructionKey]);
          }
        }
      }
      const profileRecord = parsed as Record<string, unknown>;
      if (findPrivateContextLeak(JSON.stringify(profileRecord.initial_roleplay), privateSourceValues)) {
        throw new ProfileGenerationError("profile_schema_invalid_initial_roleplay_private_source_leak", metadata);
      }
      await trace("output_validated", provider);
      metadata.requestTrace = requestTrace;
      return { ...metadata, profile: parsed as Record<string, unknown> };
    } catch (error) {
      // Include earlier safe failover attempts (for example DeepInfra 429)
      // even when the later provider also fails.
      if (error instanceof ProfileGenerationError) {
        error.metadata.providerAttempts = providerAttempts;
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new ProfileGenerationError("provider_fallback_exhausted", {
    model: CHARACTER_PROFILE_MODEL,
    provider: APPROVED_OPENROUTER_PROVIDERS[APPROVED_OPENROUTER_PROVIDERS.length - 1],
    requestId: null,
    usage: {},
  });
}
const safeUsageInteger = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(2_147_483_647, Math.trunc(parsed)) : null;
};

const safeUsageCost = (usage: Record<string, unknown>): number | null => {
  const raw = usage.cost ?? usage.total_cost;
  if (raw === null || raw === undefined || raw === "") return null;
  const parsed = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

async function recordProfileUsage(
  supabase: any,
  item: WorkItem,
  generated: ProfileUsageMetadata | null,
  status: "generated" | "failed",
  errorCode: string | null = null,
): Promise<void> {
  const usage = generated?.usage ?? {};
  try {
    const { error } = await supabase.from("character_profile_organization_usage").insert({
      character_id: item.character_id,
      author_id: item.author_id,
      source_hash: item.source_hash,
      model: generated?.model || CHARACTER_PROFILE_MODEL,
      provider: generated?.provider || "deepinfra",
      gateway_request_id: generated?.requestId || null,
      prompt_tokens: safeUsageInteger(usage.prompt_tokens),
      completion_tokens: safeUsageInteger(usage.completion_tokens),
      total_tokens: safeUsageInteger(usage.total_tokens),
      cost_usd: safeUsageCost(usage),
      status,
      error_code: errorCode,
      processed_at: new Date().toISOString(),
    });
    if (error) {
      console.error("character_profile_usage_write_failed", {
        code: safeCode(error, "usage_write_failed"),
      });
    }
  } catch (error) {
    // Usage-ledger outages must never strand a valid profile job.
    console.error("character_profile_usage_write_failed", {
      code: safeCode(error, "usage_write_failed"),
    });
  }
}

export default {
  fetch: withSupabase({ auth: ["user", "secret:default"] }, async (request, ctx) => {
    if (request.method !== "POST") {
      return Response.json({ error: "method_not_allowed" }, { status: 405 });
    }
    const supabase = ctx.supabaseAdmin;
    if (!supabase) {
      return Response.json({ error: "worker_admin_context_missing" }, { status: 500 });
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = await request.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
    } catch {
      return Response.json({ error: "invalid_json" }, { status: 400 });
    }
    const mode = typeof body.mode === "string" ? body.mode : "scheduled";
    const isManualUser = ctx.authMode === "user";
    const authorId = isManualUser
      ? String((ctx.userClaims as any)?.id || (ctx.userClaims as any)?.sub || "")
      : "";

    if (isManualUser) {
      if (Deno.env.get("ENCOUNTER_SCHEDULE_TEST_MODE") !== "true" || !authorId) {
        return Response.json({ error: "manual_profile_trigger_disabled" }, { status: 403 });
      }
      const { data: accountActive, error: accountStatusError } = await supabase.rpc(
        "account_is_active_for_user",
        { p_user_id: authorId },
      );
      if (accountStatusError) {
        return Response.json({ error: "account_status_unavailable" }, { status: 503 });
      }
      if (accountActive !== true) {
        return Response.json({ error: "account_deletion_pending", ai_called: false }, { status: 403 });
      }
      if (mode === "status") {
        const { data: nextJob, error: nextError } = await supabase.rpc(
          "get_next_encounter_schedule_character_for_author",
          { p_author_id: authorId },
        );
        if (nextError) return Response.json({ error: "profile_status_unavailable" }, { status: 503 });

        // Inspection is intentionally separate from the next-generation queue.
        // Show the author's most recently saved profile and its existing schedules
        // without claiming a job, invoking a model, or changing any schedule data.
        const { data: inspectionProfile, error: inspectionProfileError } = await supabase
          .from("character_profile_organization")
          .select("character_id,profile,model,generated_at,updated_at")
          .eq("author_id", authorId)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (inspectionProfileError) {
          return Response.json({ error: "profile_inspection_unavailable" }, { status: 503 });
        }

        let inspectionCharacterName: string | null = null;
        let inspectionSchedules: Record<string, unknown>[] = [];
        if (inspectionProfile?.character_id) {
          const [characterResult, scheduleResult] = await Promise.all([
            supabase.from("characters").select("name")
              .eq("id", inspectionProfile.character_id).eq("author_id", authorId).maybeSingle(),
            supabase.from("character_schedules")
              .select("id,weekday,day_type,start_time,end_time,location_key,location_description,activity,scene_description,priority,is_active,source_type,variant_key,variant_weight,special_event_key,encounter_greeting,is_outdoor,rain_fallback_location_key,rain_fallback_activity,rain_fallback_greeting,updated_at")
              .eq("character_id", inspectionProfile.character_id)
              .eq("is_active", true)
              .order("day_type", { ascending: true })
              .order("weekday", { ascending: true })
              .order("start_time", { ascending: true })
              .order("variant_key", { ascending: true })
              .limit(240),
          ]);
          if (characterResult.error || scheduleResult.error) {
            return Response.json({ error: "schedule_inspection_unavailable" }, { status: 503 });
          }
          inspectionCharacterName = characterResult.data?.name || null;
          inspectionSchedules = Array.isArray(scheduleResult.data)
            ? scheduleResult.data as Record<string, unknown>[] : [];
        }

        if (!nextJob?.character_id) {
          return Response.json({
            status: "no_pending_schedule_jobs",
            profile_ready: false,
            inspection_character_id: inspectionProfile?.character_id || null,
            inspection_character_name: inspectionCharacterName,
            inspection_profile: inspectionProfile?.profile || null,
            inspection_model: inspectionProfile?.model || null,
            inspection_updated_at: inspectionProfile?.updated_at || null,
            inspection_schedules: inspectionSchedules,
          });
        }
        const [profileResult, jobResult] = await Promise.all([
          supabase.rpc("get_character_ai_profile_for_chat", {
            p_character_id: nextJob.character_id,
            p_author_id: authorId,
          }),
          supabase.from("character_profile_organization_jobs")
            .select("status,last_error_code,updated_at,available_at")
            .eq("character_id", nextJob.character_id).eq("author_id", authorId).maybeSingle(),
        ]);
        if (profileResult.error || jobResult.error) {
          return Response.json({ error: "profile_status_unavailable" }, { status: 503 });
        }
        const profile = profileResult.data && typeof profileResult.data === "object" &&
          !Array.isArray(profileResult.data) ? profileResult.data as Record<string, unknown> : null;
        const lifeContext = profile?.life_context && typeof profile.life_context === "object" &&
          !Array.isArray(profile.life_context) ? profile.life_context as Record<string, unknown> : null;
        const lifeContextKeys = [
          "work_environment", "residence_environment", "daily_routines", "interests_and_leisure",
          "social_circles", "recurring_places", "environmental_constraints",
        ];
        const profileReady = !!profile && profile.schema_version === "1.1" && !!lifeContext &&
          Object.keys(lifeContext).length === lifeContextKeys.length &&
          lifeContextKeys.every((key) => Object.prototype.hasOwnProperty.call(lifeContext, key));
        return Response.json({
          status: "available",
          next_character_id: nextJob.character_id,
          next_character_name: nextJob.character_name || "角色",
          profile_ready: profileReady,
          profile_job_status: jobResult.data?.status || "missing",
          profile_error_code: jobResult.data?.last_error_code || null,
          profile_updated_at: jobResult.data?.updated_at || null,
          profile_available_at: jobResult.data?.available_at || null,
          profile_preview: profileReady ? profile : null,
          model: CHARACTER_PROFILE_MODEL,
          inspection_character_id: inspectionProfile?.character_id || null,
          inspection_character_name: inspectionCharacterName,
          inspection_profile: inspectionProfile?.profile || null,
          inspection_model: inspectionProfile?.model || null,
          inspection_updated_at: inspectionProfile?.updated_at || null,
          inspection_schedules: inspectionSchedules,
        });
      }
      if (mode !== "manual") {
        return Response.json({ error: "manual_profile_mode_only" }, { status: 403 });
      }
    } else if (mode !== "scheduled") {
      return Response.json({ error: "scheduled_profile_worker_only" }, { status: 403 });
    }

    const apiKey = Deno.env.get("OPENROUTER_API_KEY");
    if (!apiKey) {
      return Response.json({ error: "profile_worker_provider_key_missing" }, { status: 503 });
    }

    let items: WorkItem[] = [];
    let manualCharacterName = "";
    if (isManualUser) {
      const { data: claim, error } = await supabase.rpc("claim_next_encounter_character_profile_job", {
        p_author_id: authorId,
      });
      if (error) {
        return Response.json({
          error: "profile_job_claim_failed",
          code: safeCode(error, "claim_failed"),
        }, { status: 500 });
      }
      const claimRow = claim && typeof claim === "object" ? claim as Record<string, unknown> : {};
      const claimStatus = String(claimRow.status || "not_ready");
      if (claimStatus === "already_completed") {
        return Response.json({
          status: "already_completed",
          character_id: claimRow.character_id || null,
          character_name: claimRow.character_name || "角色",
          profile_preview: claimRow.profile || null,
          model: CHARACTER_PROFILE_MODEL,
          ai_called: false,
        });
      }
      if (claimStatus !== "claimed") {
        return Response.json({
          status: claimStatus,
          character_id: claimRow.character_id || null,
          character_name: claimRow.character_name || null,
          error_code: claimRow.error_code || null,
          job_status: claimRow.job_status || null,
          available_at: claimRow.available_at || null,
          ai_called: false,
        }, { status: claimStatus === "no_pending_schedule_jobs" ? 200 : 409 });
      }
      const item = claimRow.item && typeof claimRow.item === "object"
        ? claimRow.item as WorkItem : null;
      if (!item) return Response.json({ error: "claimed_job_invalid" }, { status: 503 });
      items = [item];
      manualCharacterName = String(claimRow.character_name || "角色");
    } else {
      const { data, error } = await supabase.rpc("claim_character_profile_organization_jobs", {
        p_limit: MAX_BATCH,
      });
      if (error) {
        return Response.json({
          error: "profile_job_claim_failed",
          code: safeCode(error, "claim_failed"),
        }, { status: 500 });
      }
      items = (Array.isArray(data) ? data : []).slice(0, MAX_BATCH) as WorkItem[];
    }

    const summary = { claimed: items.length, completed: 0, retried: 0, failed: 0, stale: 0 };
    let manualProfilePreview: Record<string, unknown> | null = null;
    let manualFailureCode: string | null = null;
    let manualAiCallStarted = false;

    for (const item of items) {
      let usageRecorded = false;
      let diagnosticId: string | null = null;
      let generatedMetadata: ProfileUsageMetadata | null = null;
      try {
        if (!item.character_id || !item.author_id || !item.source_hash ||
          !item.lease_token || !Number.isSafeInteger(item.lease_generation)) {
          throw new Error("claimed_job_invalid");
        }
        if (isManualUser && item.author_id !== authorId) {
          throw new Error("manual_profile_author_mismatch");
        }
        const { data: accountActive, error: accountStatusError } = await supabase.rpc(
          "account_is_active_for_user",
          { p_user_id: item.author_id },
        );
        if (accountStatusError) throw new Error("account_status_check_failed");
        if (accountActive !== true) {
          if (isManualUser) manualFailureCode = "account_deletion_pending";
          const { error: releaseError } = await supabase.rpc("fail_character_profile_organization_job", {
            p_character_id: item.character_id,
            p_lease_token: item.lease_token,
            p_lease_generation: item.lease_generation,
            p_error_code: "account_deletion_pending",
          });
          if (releaseError) throw new Error("pending_account_job_release_failed");
          summary.stale++;
          continue;
        }
        if (!item.source_payload || typeof item.source_payload !== "object") {
          throw new Error("claimed_job_invalid");
        }
        const sourceValidation = validateCharacterProfileSourcePayload(item.source_payload);
        if (!sourceValidation.ok) throw new Error(sourceValidation.errors[0] || "source_payload_invalid");
        if (isManualUser) manualAiCallStarted = true;
        // Persist a checkpoint before contacting the provider. If the worker is
        // interrupted mid-request, the diagnostic still shows that generation began.
        diagnosticId = await recordAiGenerationDiagnostic(supabase, {
          generationType: "character_profile", userId: item.author_id, characterId: item.character_id,
          sourceRef: item.source_hash, model: CHARACTER_PROFILE_MODEL, provider: null,
          status: "received",
          metadata: { request_stage: "request_prepared", persistence_status: "not_started" },
        });
        const generated = await generateProfile(item, apiKey, async (requestTrace) => {
          await updateAiGenerationDiagnostic(supabase, diagnosticId, {
            metadata: { request_stage: requestTrace[requestTrace.length - 1]?.stage || "unknown", request_trace: requestTrace },
          });
        });
        generatedMetadata = generated;
        const { data: activeAfterGeneration, error: activeAfterGenerationError } = await supabase.rpc(
          "account_is_active_for_user",
          { p_user_id: item.author_id },
        );
        if (activeAfterGenerationError || activeAfterGeneration !== true) {
          const blockedCode = activeAfterGenerationError
            ? "account_status_check_failed" : "account_deletion_pending";
          generatedMetadata = null;
          await updateAiGenerationDiagnostic(supabase, diagnosticId, {
            status: "failed",
            failureStage: "account_deletion",
            failureCode: blockedCode,
            rawResponseBody: null,
            rawOutputText: null,
            refusalText: null,
            usage: generated.usage || {},
            metadata: { persistence_status: "blocked_account_deletion", provider_attempts: generated.providerAttempts || [] },
          });
          await recordProfileUsage(supabase, item, generated, "failed", blockedCode);
          usageRecorded = true;
          const { data: releaseStatus, error: releaseError } = await supabase.rpc(
            "fail_character_profile_organization_job",
            {
              p_character_id: item.character_id,
              p_lease_token: item.lease_token,
              p_lease_generation: item.lease_generation,
              p_error_code: blockedCode,
            },
          );
          if (isManualUser) manualFailureCode = blockedCode;
          if (releaseError) summary.failed++;
          else if (releaseStatus === "account_deletion_pending") summary.stale++;
          else if (releaseStatus === "retry_scheduled") summary.retried++;
          else summary.failed++;
          continue;
        }
        // Keep one diagnostic row from request start through persistence completion.
        const generatedDiagnostic = {
          model: generated.model, provider: generated.provider, requestId: generated.requestId,
          httpStatus: generated.httpStatus, finishReason: generated.finishReason,
          responseContentType: generated.responseContentType, responseBodyLength: generated.responseBodyLength,
          rawResponseBody: generated.rawResponseBody, responseParsed: generated.responseParsed,
          rawOutputText: generated.rawOutputText || JSON.stringify(generated.profile),
          refusalText: generated.refusalText, usage: generated.usage,
          metadata: { persistence_status: "pending", provider_attempts: generated.providerAttempts || [], request_trace: generated.requestTrace || [] },
        };
        if (diagnosticId) {
          await updateAiGenerationDiagnostic(supabase, diagnosticId, generatedDiagnostic);
        } else {
          diagnosticId = await recordAiGenerationDiagnostic(supabase, {
            generationType: "character_profile", userId: item.author_id, characterId: item.character_id,
            sourceRef: item.source_hash, status: "received", ...generatedDiagnostic,
          });
        }
        await recordProfileUsage(supabase, item, generated, "generated");
        usageRecorded = true;
        // The provider has already completed and may have billed this request.
        // Retry persistence with the same in-memory profile; never regenerate here.
        const status = await completeProfileWithRetry(supabase, item, generated.profile);
        if (status === "account_deletion_pending") {
          generatedMetadata = null;
          await updateAiGenerationDiagnostic(supabase, diagnosticId, {
            status: "failed",
            failureStage: "account_deletion",
            failureCode: "account_deletion_pending",
            rawResponseBody: null,
            rawOutputText: null,
            refusalText: null,
            metadata: { persistence_status: "blocked_account_deletion" },
          });
          if (isManualUser) manualFailureCode = "account_deletion_pending";
          summary.stale++;
          continue;
        }
        if (status === "completed") {
          await updateAiGenerationDiagnostic(supabase, diagnosticId, {
            status: "completed", failureStage: null, failureCode: null,
            metadata: { persistence_status: "completed" },
          });
          summary.completed++;
          if (isManualUser) manualProfilePreview = generated.profile;
        } else {
          const completionCode = status === "stale_source"
            ? "profile_source_changed_before_save" : "profile_completion_not_committed";
          await updateAiGenerationDiagnostic(supabase, diagnosticId, {
            status: "failed", failureStage: "profile_persistence", failureCode: completionCode,
            metadata: { persistence_status: status || "empty_result" },
          });
          if (status === "stale_source") summary.stale++;
          else summary.failed++;
        }
      } catch (error) {
        const code = safeCode(error, "profile_generation_failed");
        if (isManualUser) manualFailureCode = code;
        const failedMetadata = error instanceof ProfileGenerationError ? error.metadata : generatedMetadata;
        const failureStage = generatedMetadata ? "profile_persistence" : profileFailureStage(error);
        const validationErrors = code.startsWith("profile_schema_invalid_")
          ? [code] : code === "model_json_invalid" ? ["model_json_invalid"] : [];
        const diagnosticUpdate = {
          status: "failed" as const,
          failureStage,
          failureCode: code,
          validationErrors,
          model: failedMetadata?.model || CHARACTER_PROFILE_MODEL,
          provider: failedMetadata?.provider || null,
          requestId: failedMetadata?.requestId || null,
          httpStatus: failedMetadata?.httpStatus ?? null,
          finishReason: failedMetadata?.finishReason || null,
          responseContentType: failedMetadata?.responseContentType || null,
          responseBodyLength: failedMetadata?.responseBodyLength ?? null,
          responseParsed: failedMetadata?.responseParsed ?? null,
          rawResponseBody: failedMetadata?.rawResponseBody || null,
          rawOutputText: failedMetadata?.rawOutputText || null,
          refusalText: failedMetadata?.refusalText || null,
          usage: failedMetadata?.usage || {},
          metadata: {
            ai_call_started: manualAiCallStarted,
            persistence_failed_after_generation: !!generatedMetadata,
            provider_attempts: failedMetadata?.providerAttempts || [],
            request_trace: failedMetadata?.requestTrace || [],
          },
        };
        if (diagnosticId) {
          await updateAiGenerationDiagnostic(supabase, diagnosticId, diagnosticUpdate);
        } else if (item.character_id && item.author_id && item.source_hash) {
          await recordAiGenerationDiagnostic(supabase, {
            generationType: "character_profile", userId: item.author_id, characterId: item.character_id,
            sourceRef: item.source_hash,
            model: failedMetadata?.model || CHARACTER_PROFILE_MODEL,
            provider: failedMetadata?.provider || null,
            requestId: failedMetadata?.requestId || null,
            httpStatus: failedMetadata?.httpStatus ?? null,
            finishReason: failedMetadata?.finishReason || null,
            responseContentType: failedMetadata?.responseContentType || null,
            responseBodyLength: failedMetadata?.responseBodyLength ?? null,
            responseParsed: failedMetadata?.responseParsed ?? null,
            rawResponseBody: failedMetadata?.rawResponseBody || null,
            rawOutputText: failedMetadata?.rawOutputText || null,
            refusalText: failedMetadata?.refusalText || null,
            usage: failedMetadata?.usage || {},
            status: "failed",
            failureStage,
            failureCode: code,
            validationErrors,
            metadata: {
              ai_call_started: manualAiCallStarted,
              persistence_failed_after_generation: !!generatedMetadata,
              provider_attempts: failedMetadata?.providerAttempts || [],
            },
          });
        }
        if (!usageRecorded && failedMetadata) {
          await recordProfileUsage(supabase, item, failedMetadata, "failed", code);
          usageRecorded = true;
        }
        const { data: failureStatus, error: failureError } = await supabase.rpc(
          "fail_character_profile_organization_job",
          {
            p_character_id: item.character_id,
            p_lease_token: item.lease_token,
            p_lease_generation: item.lease_generation,
            p_error_code: code,
          },
        );
        if (failureError) {
          summary.failed++;
          console.error("character_profile_failure_reporting_failed", {
            code: safeCode(failureError, "failure_rpc_failed"),
          });
        } else if (failureStatus === "retry_scheduled") {
          summary.retried++;
        } else if (failureStatus === "account_deletion_pending") {
          summary.stale++;
        } else {
          summary.failed++;
        }
      }
    }

    if (isManualUser) {
      const completed = summary.completed === 1 && !!manualProfilePreview;
      return Response.json({
        status: completed ? "completed" : summary.failed ? "failed" : summary.stale ? "stale_source" : "not_completed",
        ok: completed,
        character_id: items[0]?.character_id || null,
        character_name: manualCharacterName || "角色",
        model: CHARACTER_PROFILE_MODEL,
        profile_preview: manualProfilePreview,
        error_code: manualFailureCode,
        ai_called: manualAiCallStarted,
        summary,
      }, { status: summary.failed === 0 ? 200 : 207 });
    }

    return Response.json({ ok: summary.failed === 0, summary }, {
      status: summary.failed === 0 ? 200 : 207,
    });
  }),
};
