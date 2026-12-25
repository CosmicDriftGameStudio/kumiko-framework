import { buildEntityTable, insertOne } from "@cosmicdrift/kumiko-framework/db";
import {
  createBooleanField,
  createEntity,
  createNumberField,
  createTextField,
  createTimestampField,
  type MultiStreamApplyFn,
} from "@cosmicdrift/kumiko-framework/engine";
import { parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { resolveAiCallCostUsd } from "./cost-resolution.ts";

const callMetadataText = () =>
  createTextField({ personal: false, reason: "ai_call_technical_metadata" });
const tokenCount = () => createNumberField({ integer: true });

export const aiCallReadEntity = createEntity({
  name: "ai-call-read",
  table: "read_ai_calls",
  fields: {
    runId: callMetadataText(),
    handlerName: callMetadataText(),
    providerId: callMetadataText(),
    requestedModel: callMetadataText(),
    respondedModel: callMetadataText(),
    // respondedModel ?? requestedModel as its own column: a where-object has no OR.
    model: callMetadataText(),
    promptVersion: callMetadataText(),
    stopReason: callMetadataText(),
    requestedEffort: callMetadataText(),
    appliedEffort: callMetadataText(),
    inputTokens: tokenCount(),
    outputTokens: tokenCount(),
    cacheCreationInputTokens: tokenCount(),
    cacheReadInputTokens: tokenCount(),
    requestedMaxTokens: tokenCount(),
    appliedMaxTokens: tokenCount(),
    usageEstimated: createBooleanField(),
    streamed: createBooleanField(),
    reportedCostUsd: createNumberField(),
    costUsd: createNumberField(),
    malformed: createBooleanField({ required: true }),
    createdAt: createTimestampField({ required: true }),
  },
  indexes: [{ columns: ["tenantId", "createdAt"], name: "ai_calls_tenant_created_idx" }],
});

export const aiCallsReadTable = buildEntityTable(aiCallReadEntity);

// The counters come from the provider endpoint and land in Postgres integer columns: a value the
// column refuses would halt this projection for every tenant.
const storedTokenCount = z.number().int().nonnegative().max(2_147_483_647);

const tokenUsageSchema = z.object({
  inputTokens: storedTokenCount,
  outputTokens: storedTokenCount,
  cacheCreationInputTokens: storedTokenCount.optional(),
  cacheReadInputTokens: storedTokenCount.optional(),
  reasoningTokens: z.number().optional(),
});

// Mirrors buildAiCallPayload in provenance.ts (the writer). providerId/
// handlerName/runId/promptVersion are minted inside provenance.ts itself, so
// they stay required; everything that crosses the provider-adapter boundary
// (stopReason, usage, inputHash, latencyMs) stays loose — an adapter leaking
// an unmapped value must not turn a real priced call into a dropped row.
const aiCallPayloadSchema = z.object({
  providerId: z.string(),
  handlerName: z.string(),
  runId: z.string(),
  requestedModel: z.string().optional(),
  promptVersion: z.string(),
  inputHash: z.string().optional(),
  latencyMs: z.number().optional(),
  stopReason: z.string(),
  respondedModel: z.string().optional(),
  respondedProvider: z.string().optional(),
  providerCallId: z.string().optional(),
  usage: tokenUsageSchema.optional().catch(undefined),
  usageEstimated: z.boolean().optional(),
  reportedCostUsd: z.number().optional(),
  costUsd: z.number().optional(),
  requestedEffort: z.string().optional(),
  appliedEffort: z.string().optional(),
  requestedMaxTokens: storedTokenCount.optional().catch(undefined),
  appliedMaxTokens: storedTokenCount.optional().catch(undefined),
  streamed: z.boolean().optional(),
  errorKind: z.string().optional(),
  httpStatus: z.number().optional(),
});

type AiCallPayload = z.infer<typeof aiCallPayloadSchema>;

// A payload that doesn't match the writer's schema is never crashed on and
// never silently dropped — it becomes a `malformed` row the ledger counts.
function parseAiCallPayload(payload: unknown): AiCallPayload | undefined {
  const candidate =
    typeof payload === "string" ? parseJsonSafe<unknown>(payload, undefined) : payload;
  const result = aiCallPayloadSchema.safeParse(candidate);
  return result.success ? result.data : undefined;
}

export const projectAiCallRecorded: MultiStreamApplyFn = async (event, tx) => {
  const identity = { id: event.aggregateId, tenantId: event.tenantId, createdAt: event.createdAt };
  const payload = parseAiCallPayload(event.payload);
  if (!payload) {
    await insertOne(tx, aiCallsReadTable, { ...identity, malformed: true });
    return;
  }

  // Events recorded before the cost was written into them are priced from the price list as before.
  const costUsd =
    payload.costUsd ??
    resolveAiCallCostUsd({
      usage: payload.usage,
      requestedModel: payload.requestedModel,
      respondedModel: payload.respondedModel,
      reportedCostUsd: payload.reportedCostUsd,
      // Always three fractional digits, even for whole seconds or sub-ms instants.
      createdAt: event.createdAt.toString({ fractionalSecondDigits: 3 }),
    });

  await insertOne(tx, aiCallsReadTable, {
    ...identity,
    runId: payload.runId,
    handlerName: payload.handlerName,
    providerId: payload.providerId,
    requestedModel: payload.requestedModel ?? null,
    respondedModel: payload.respondedModel ?? null,
    model: payload.respondedModel ?? payload.requestedModel ?? null,
    promptVersion: payload.promptVersion,
    stopReason: payload.stopReason,
    requestedEffort: payload.requestedEffort ?? null,
    appliedEffort: payload.appliedEffort ?? null,
    ...aiCallTokenColumns(payload),
    reportedCostUsd: payload.reportedCostUsd ?? null,
    costUsd,
    malformed: false,
  });
};

function aiCallTokenColumns(payload: AiCallPayload) {
  return {
    inputTokens: payload.usage?.inputTokens ?? null,
    outputTokens: payload.usage?.outputTokens ?? null,
    cacheCreationInputTokens: payload.usage?.cacheCreationInputTokens ?? null,
    cacheReadInputTokens: payload.usage?.cacheReadInputTokens ?? null,
    requestedMaxTokens: payload.requestedMaxTokens ?? null,
    appliedMaxTokens: payload.appliedMaxTokens ?? null,
    // createBooleanField always carries default false, so these columns are NOT NULL.
    usageEstimated: payload.usageEstimated ?? false,
    streamed: payload.streamed ?? false,
  };
}
