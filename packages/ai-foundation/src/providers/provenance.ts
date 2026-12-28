// Provenance decorator — wraps an LLMProvider so every `chat`/`chatStream`
// call is recorded as an `ai-call` event, without the consumer (ai-agent,
// ai-tasks, ...) doing anything. Wired once, at the chokepoint where every
// productive provider is built (`buildFromPlugin` in feature.ts).
//
// **No prompt/output content ever reaches the payload** — only hashes keyed
// with the tenant id, so the append-only event-store never becomes a second
// place PII/prompt content leaks from and equal prompts of two tenants never
// share a hash. The payload carries no user id: the user is not read from it.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import type { TenantDb, UncheckedSystemDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type HandlerContext,
  type JobContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  appendProvenanceEvent,
  type EventMetadata,
} from "@cosmicdrift/kumiko-framework/event-store";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { errorCodeOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type CostableAiCall, resolveAiCallCostUsd } from "./cost-resolution.ts";
import { aiFoundationMetrics } from "./platform-budget-metrics.ts";
import { isCallNotSentError } from "./provider-failure.ts";
import type { ProviderApiKeySource } from "./resolve-provider-api-key.ts";
import {
  outsideTransactionDbForTenant,
  transactionDbForTenant,
} from "./tenant-scoped-system-db.ts";
import type {
  ChatRequest,
  ChatResponse,
  ChatStreamDelta,
  LLMProvider,
  TokenUsage,
} from "./types.ts";
import {
  attachSettledUsage,
  createUsageTracker,
  type SettledUsage,
  type UsageOutcome,
} from "./usage-settlement.ts";

const AI_CALL_AGGREGATE_TYPE = "ai-call";
export const AI_CALL_RECORDED_EVENT_TYPE = "ai-foundation:ai-call-recorded";

/** The fields the decorator reads; a HandlerContext and a JobContext both fit. */
export type ProvenanceContext = {
  readonly db: TenantDb & { readonly outsideTransaction?: TenantDb | undefined };
  readonly systemDb?: UncheckedSystemDb | undefined;
  readonly obs: Pick<HandlerContext["obs"], "log" | "metricsFor">;
  readonly triggeredBy?: JobContext["triggeredBy"];
  readonly user?: SessionUser;
};

export type AiCallMeta = {
  readonly tenantId: string;
  readonly providerId: string;
  readonly requestedModel?: string;
  readonly handlerName: string;
  /** Which API key the provider actually used; absent when the plugin resolved none. */
  readonly apiKeySource?: ProviderApiKeySource;
};

// =============================================================================
// Run-scope — groups the calls of one unit of work under one runId. A call
// outside any withAiRun scope is its own run (runId == callId): no null case,
// so provenance queries never special-case "unscoped".
// =============================================================================

type AiRunScope = { readonly runId: string };
const aiRunStorage = new AsyncLocalStorage<AiRunScope>();

export function currentAiRunId(): string | undefined {
  return aiRunStorage.getStore()?.runId;
}

export function withAiRun<T>(fn: () => Promise<T>): Promise<T> {
  return aiRunStorage.run({ runId: generateId() }, fn);
}

// =============================================================================
// Hashing — content-free fingerprints of what was sent, never the content
// itself.
// =============================================================================

// ponytail: both hash JSON.stringify's key order, not semantic content — a
// prompt-assembly refactor that reorders keys flips these hashes even though
// nothing meaningful changed. Intended (new shape → new version to track),
// but worth knowing when a hash flip looks like a false alarm.
//
// promptVersion covers the stable, model-visible shape of the request
// (cacheable prefix, tool schemas); inputHash covers the full request
// including messages. inputHash's material spreads promptVersionMaterial so
// a field added only there can't be forgotten in the other hash (it happened
// once already, with maxTokens). Both hashes land in the append-only ai-call
// event, so JSON.stringify's key order (cacheable, messages, tools,
// toolChoice) must stay exactly as it was before this dedup — seeding
// `cacheable`/`messages` first and Object.assign-ing the rest in keeps that
// order without the "same key twice" TS2783 a literal reorder would hit.
function promptVersionMaterial(request: ChatRequest) {
  return {
    cacheable: request.cacheable,
    tools: request.tools,
    toolChoice: request.toolChoice,
  };
}

function hashPromptVersion(tenantId: string, request: ChatRequest): string {
  return tenantSaltedDigest(tenantId, JSON.stringify(promptVersionMaterial(request)), 12);
}

// The key (tenant id) is not secret: it only separates tenants, it does not defend against guessing a known body.
export function tenantSaltedDigest(
  tenantId: string,
  data: string | Uint8Array,
  length: number,
): string {
  return createHmac("sha256", tenantId).update(data).digest("hex").slice(0, length);
}

function hashInput(tenantId: string, request: ChatRequest): string {
  const material: {
    cacheable: ChatRequest["cacheable"];
    messages: ChatRequest["messages"];
  } & Partial<ReturnType<typeof promptVersionMaterial>> = {
    cacheable: request.cacheable,
    messages: request.messages,
  };
  Object.assign(material, promptVersionMaterial(request));
  return tenantSaltedDigest(tenantId, JSON.stringify(material), 16);
}

// =============================================================================
// Error description — name only, NEVER err.message. Provider errors
// regularly echo request fragments back (bad-request bodies, validation
// details) — that would put content in an append-only store.
// =============================================================================

type HttpStatusCarrier = { readonly httpStatus?: unknown; readonly status?: unknown };

function isHttpStatusCarrier(err: unknown): err is HttpStatusCarrier {
  return typeof err === "object" && err !== null;
}

function extractHttpStatus(err: unknown): number | undefined {
  if (!isHttpStatusCarrier(err)) return undefined;
  const status = err.httpStatus ?? err.status;
  return typeof status === "number" ? status : undefined;
}

function extractErrorKind(err: unknown): string {
  return err instanceof Error ? err.name : "UnknownError";
}

// =============================================================================
// Event payload
// =============================================================================

type AiCallStopReason = ChatResponse["stopReason"] | "aborted";

type ChatOutcome =
  | { readonly kind: "success"; readonly response: ChatResponse }
  | {
      readonly kind: "error";
      readonly error: unknown;
      readonly settled?: SettledUsage | undefined;
    }
  | { readonly kind: "aborted"; readonly settled?: SettledUsage | undefined };

function appliedSettingsFields(settings: ChatResponse["appliedSettings"]): Record<string, unknown> {
  if (!settings) return {};
  const { effort, maxTokens, streamed } = settings;
  return {
    ...(effort?.requested !== undefined && { requestedEffort: effort.requested }),
    ...(effort?.applied !== undefined && { appliedEffort: effort.applied }),
    ...(maxTokens.requested !== undefined && { requestedMaxTokens: maxTokens.requested }),
    appliedMaxTokens: maxTokens.applied,
    streamed,
  };
}

// `usageEstimated` is written only when true; absent means the usage is what
// the provider reported (every success, and errors that carried real usage).
function settledUsageFields(settled: SettledUsage | undefined): Record<string, unknown> {
  if (!settled) return {};
  return { usage: settled.usage, ...(settled.estimated && { usageEstimated: true }) };
}

// The price is fixed at write time: a rebuild after a price-list change must not move recorded costs.
function recordedCostFields(call: Omit<CostableAiCall, "createdAt">): { costUsd?: number } {
  const costUsd = resolveAiCallCostUsd({
    ...call,
    createdAt: Temporal.Now.instant().toString({ fractionalSecondDigits: 3 }),
  });
  return costUsd === null ? {} : { costUsd };
}

export type RequestFingerprint = { readonly promptVersion: string; readonly inputHash: string };

function sharedPayloadFields(
  meta: AiCallMeta,
  runId: string,
  fingerprint: RequestFingerprint,
  latencyMs: number,
) {
  return {
    providerId: meta.providerId,
    handlerName: meta.handlerName,
    runId,
    ...(meta.apiKeySource !== undefined && { apiKeySource: meta.apiKeySource }),
    ...(meta.requestedModel !== undefined && { requestedModel: meta.requestedModel }),
    promptVersion: fingerprint.promptVersion,
    inputHash: fingerprint.inputHash,
    latencyMs,
  };
}

function buildAiCallPayload(
  meta: AiCallMeta,
  runId: string,
  request: ChatRequest,
  latencyMs: number,
  outcome: ChatOutcome,
): Record<string, unknown> {
  const shared = sharedPayloadFields(
    meta,
    runId,
    {
      promptVersion: hashPromptVersion(meta.tenantId, request),
      inputHash: hashInput(meta.tenantId, request),
    },
    latencyMs,
  );

  if (outcome.kind === "success") {
    const { response } = outcome;
    return {
      ...shared,
      ...(response.respondedModel !== undefined && { respondedModel: response.respondedModel }),
      ...(response.respondedProvider !== undefined && {
        respondedProvider: response.respondedProvider,
      }),
      ...(response.providerCallId !== undefined && { providerCallId: response.providerCallId }),
      usage: response.usage,
      ...(response.reportedCostUsd !== undefined && {
        reportedCostUsd: response.reportedCostUsd,
      }),
      ...recordedCostFields({
        usage: response.usage,
        respondedModel: response.respondedModel,
        requestedModel: meta.requestedModel,
        reportedCostUsd: response.reportedCostUsd,
      }),
      stopReason: response.stopReason,
      ...appliedSettingsFields(response.appliedSettings),
    };
  }

  if (outcome.kind === "error") {
    const stopReason: AiCallStopReason = "error";
    return {
      ...shared,
      stopReason,
      ...settledUsageFields(outcome.settled),
      ...(outcome.settled === undefined && isCallNotSentError(outcome.error)
        ? { costUsd: 0 }
        : recordedCostFields({
            usage: outcome.settled?.usage,
            respondedModel: undefined,
            requestedModel: meta.requestedModel,
            reportedCostUsd: undefined,
          })),
      errorKind: extractErrorKind(outcome.error),
      ...(extractHttpStatus(outcome.error) !== undefined && {
        httpStatus: extractHttpStatus(outcome.error),
      }),
    };
  }

  const stopReason: AiCallStopReason = "aborted";
  return {
    ...shared,
    ...settledUsageFields(outcome.settled),
    ...recordedCostFields({
      usage: outcome.settled?.usage,
      respondedModel: undefined,
      requestedModel: meta.requestedModel,
      reportedCostUsd: undefined,
    }),
    stopReason,
  };
}

function buildAiCallMetadata(ctx: ProvenanceContext, tenantId: string): EventMetadata {
  const reqCtx = requestContext.get();
  // A systemScope caller from another tenant must not leave its user id in this tenant's stream.
  const userId =
    ctx.user?.tenantId === tenantId
      ? ctx.user.id
      : ctx.triggeredBy?.tenantId === tenantId
        ? ctx.triggeredBy.id
        : createSystemUser(tenantId).id;
  return {
    userId,
    ...(reqCtx?.requestId !== undefined && { requestId: reqCtx.requestId }),
    ...(reqCtx?.correlationId !== undefined && { correlationId: reqCtx.correlationId }),
    ...(reqCtx?.causationId !== undefined && { causationId: reqCtx.causationId }),
  };
}

const PROVENANCE_TENANT_REASON =
  "ai-foundation provenance: record the ai call under the tenant it was made for";

// ctx.db.outsideTransaction is undefined in a job and when the dispatcher has no outsideTxSource
// wired; without the in-transaction fallback provenance would drop for every such call.
// systemScope callers have no usable ctx.db, so they record through their system db narrowed
// to the tenant the call was made for.
function provenanceTarget(
  ctx: ProvenanceContext,
  tenantId: string,
): { readonly db: TenantDb; readonly outsideTransaction: boolean } {
  if (ctx.systemDb) {
    const reason = `${PROVENANCE_TENANT_REASON} ${tenantId}`;
    const outside = outsideTransactionDbForTenant(ctx.systemDb, tenantId, reason);
    return outside
      ? { db: outside, outsideTransaction: true }
      : { db: transactionDbForTenant(ctx.systemDb, tenantId, reason), outsideTransaction: false };
  }
  const outside = ctx.db.outsideTransaction;
  return outside
    ? { db: outside, outsideTransaction: true }
    : { db: ctx.db, outsideTransaction: false };
}

// Recording never kills the AI call: a broken provenance write must not fail
// the feature that asked for the chat completion. Failures are counted and
// logged by name and code only (a database message can quote the payload).
async function persistAiCall(
  ctx: ProvenanceContext,
  meta: AiCallMeta,
  callId: string,
  runId: string,
  buildPayload: () => Record<string, unknown>,
): Promise<void> {
  try {
    const { db: target, outsideTransaction } = provenanceTarget(ctx, meta.tenantId);
    if (!outsideTransaction) {
      ctx.obs.log.warn(
        "ai-foundation: no db.outsideTransaction wired, falling back to ctx.db for ai-call provenance",
        {
          callId,
          runId,
          handlerName: meta.handlerName,
        },
      );
    }
    await appendProvenanceEvent(target, {
      aggregateId: callId,
      aggregateType: AI_CALL_AGGREGATE_TYPE,
      tenantId: meta.tenantId,
      expectedVersion: 0,
      type: AI_CALL_RECORDED_EVENT_TYPE,
      payload: buildPayload(),
      metadata: buildAiCallMetadata(ctx, meta.tenantId),
    });
  } catch (persistError) {
    aiFoundationMetrics(ctx).inc("provenance_drop_total");
    ctx.obs.log.warn("ai-foundation: failed to record ai-call provenance", {
      callId,
      runId,
      handlerName: meta.handlerName,
      errorName: persistError instanceof Error ? persistError.name : typeof persistError,
      errorCode: errorCodeOf(persistError),
    });
  }
}

function recordAiCall(
  ctx: ProvenanceContext,
  meta: AiCallMeta,
  callId: string,
  runId: string,
  request: ChatRequest,
  latencyMs: number,
  outcome: ChatOutcome,
): Promise<void> {
  return persistAiCall(ctx, meta, callId, runId, () =>
    buildAiCallPayload(meta, runId, request, latencyMs, outcome),
  );
}

// =============================================================================
// Plain HTTP calls through a connection fetch: no ChatRequest, so the request is
// fingerprinted from its raw body and the usage is whatever the response reports.
// =============================================================================

export type ReportedConsumption = {
  readonly respondedModel?: string | undefined;
  readonly usage?: TokenUsage | undefined;
  readonly reportedCostUsd?: number | undefined;
};

export type ConnectionFetchOutcome =
  | ({ readonly kind: "success"; readonly streamed?: boolean } & ReportedConsumption)
  | ({ readonly kind: "aborted"; readonly streamed?: boolean } & ReportedConsumption)
  | { readonly kind: "http-error"; readonly httpStatus: number }
  | { readonly kind: "error"; readonly error: unknown };

function buildConnectionFetchPayload(
  meta: AiCallMeta,
  runId: string,
  fingerprint: RequestFingerprint,
  latencyMs: number,
  outcome: ConnectionFetchOutcome,
): Record<string, unknown> {
  const shared = sharedPayloadFields(meta, runId, fingerprint, latencyMs);
  if (outcome.kind === "http-error") {
    const stopReason: AiCallStopReason = "error";
    return {
      ...shared,
      stopReason,
      errorKind: "HttpStatusError",
      httpStatus: outcome.httpStatus,
    };
  }
  if (outcome.kind === "error") {
    const stopReason: AiCallStopReason = "error";
    return { ...shared, stopReason, errorKind: extractErrorKind(outcome.error) };
  }
  const stopReason: AiCallStopReason = outcome.kind === "aborted" ? "aborted" : "end_turn";
  return {
    ...shared,
    stopReason,
    ...(outcome.streamed === true && { streamed: true }),
    ...(outcome.respondedModel !== undefined && { respondedModel: outcome.respondedModel }),
    ...(outcome.usage !== undefined && { usage: outcome.usage }),
    ...(outcome.reportedCostUsd !== undefined && { reportedCostUsd: outcome.reportedCostUsd }),
    ...recordedCostFields({
      usage: outcome.usage,
      respondedModel: outcome.respondedModel,
      requestedModel: meta.requestedModel,
      reportedCostUsd: outcome.reportedCostUsd,
    }),
  };
}

export function recordConnectionFetchCall(
  ctx: ProvenanceContext,
  meta: AiCallMeta,
  callId: string,
  runId: string,
  fingerprint: RequestFingerprint,
  latencyMs: number,
  outcome: ConnectionFetchOutcome,
): Promise<void> {
  return persistAiCall(ctx, meta, callId, runId, () =>
    buildConnectionFetchPayload(meta, runId, fingerprint, latencyMs, outcome),
  );
}

// =============================================================================
// Decorator
// =============================================================================

/**
 * Wraps an LLMProvider so every `chat`/`chatStream` call records an
 * `ai-call` provenance event, then returns the response with `callId`/
 * `runId` stamped on it. `chatStream` is only added when the wrapped
 * provider has one — adding it unconditionally would advertise a capability
 * the underlying provider doesn't have.
 */
export function withProvenance(
  provider: LLMProvider,
  ctx: ProvenanceContext,
  meta: AiCallMeta,
): LLMProvider {
  const chat = async (request: ChatRequest): Promise<ChatResponse> => {
    const callId = generateId();
    const runId = currentAiRunId() ?? callId;
    const t0 = performance.now();
    const tracker = createUsageTracker(request);
    try {
      const response = await provider.chat(request);
      const latencyMs = Math.round(performance.now() - t0);
      await recordAiCall(ctx, meta, callId, runId, request, latencyMs, {
        kind: "success",
        response,
      });
      return { ...response, callId, runId };
    } catch (error) {
      const latencyMs = Math.round(performance.now() - t0);
      await recordAiCall(ctx, meta, callId, runId, request, latencyMs, {
        kind: "error",
        error,
        settled: tracker.settle({ kind: "error", error }),
      });
      throw error;
    }
  };

  // bind: class-method chatStream needs `this`; Object.create: keep prototype
  // getters/methods that a `{ ...provider }` spread would drop.
  const originalChatStream = provider.chatStream?.bind(provider);
  const chatStream = originalChatStream
    ? async function* (request: ChatRequest): AsyncIterable<ChatStreamDelta> {
        const callId = generateId();
        const runId = currentAiRunId() ?? callId;
        const t0 = performance.now();
        const tracker = createUsageTracker(request);
        const settled = (outcome: UsageOutcome) => tracker.settle(outcome);
        let recorded = false;
        try {
          for await (const delta of originalChatStream(request)) {
            const forwardToConsumer = tracker.observe(delta);
            if (delta.kind !== "done") {
              if (forwardToConsumer) yield delta;
              continue;
            }
            recorded = true;
            const latencyMs = Math.round(performance.now() - t0);
            await recordAiCall(ctx, meta, callId, runId, request, latencyMs, {
              kind: "success",
              response: delta.response,
            });
            yield { ...delta, response: { ...delta.response, callId, runId } };
          }
        } catch (error) {
          recorded = true;
          const latencyMs = Math.round(performance.now() - t0);
          const settledUsage = settled({ kind: "error", error });
          attachSettledUsage(error, settledUsage);
          await recordAiCall(ctx, meta, callId, runId, request, latencyMs, {
            kind: "error",
            error,
            settled: settledUsage,
          });
          throw error;
        } finally {
          // Consumer breaking the for-await loop before "done" makes the
          // runtime call .return() on this generator — a return completion,
          // not a throw — so only `finally` catches the abandoned tokens.
          if (!recorded) {
            const latencyMs = Math.round(performance.now() - t0);
            await recordAiCall(ctx, meta, callId, runId, request, latencyMs, {
              kind: "aborted",
              settled: settled({ kind: "aborted" }),
            });
          }
        }
      }
    : undefined;

  const wrapped = Object.create(provider) as LLMProvider;
  Object.defineProperty(wrapped, "chat", {
    value: chat,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  if (chatStream) {
    Object.defineProperty(wrapped, "chatStream", {
      value: chatStream,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return wrapped;
}
