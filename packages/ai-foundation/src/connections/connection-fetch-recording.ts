// Records a connection-fetch call as an ai-call event. Only hashes, token counts, the model name and
// the reported cost reach the event: no request or response content.

import { createHash } from "node:crypto";
import { generateId, parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import * as z from "zod";
import {
  type AiCallMeta,
  type ConnectionFetchOutcome,
  currentAiRunId,
  type ProvenanceContext,
  type ReportedConsumption,
  recordConnectionFetchCall,
  tenantSaltedDigest,
} from "../providers/provenance.ts";
import type { TokenUsage } from "../providers/types.ts";

// An invalid field is dropped on its own: one bad number must not discard the rest of the report.
const tokenCount = z.number().int().nonnegative().nullish().catch(undefined);
const reportedCost = z.number().finite().nonnegative().nullish().catch(undefined);

const usageSchema = z
  .object({
    prompt_tokens: tokenCount,
    completion_tokens: tokenCount,
    prompt_tokens_details: z
      .object({ cached_tokens: tokenCount, cache_write_tokens: tokenCount })
      .nullish()
      .catch(undefined),
    completion_tokens_details: z
      .object({ reasoning_tokens: tokenCount })
      .nullish()
      .catch(undefined),
    cost: reportedCost,
  })
  .nullish()
  .catch(undefined);

const reportingBodySchema = z.object({
  model: z.string().nullish(),
  usage: usageSchema,
});

// Same mapping as the OpenAI-compatible provider: cached and cache-write tokens are subsets of
// prompt_tokens, so they are subtracted from the input count.
function consumptionOf(body: unknown): ReportedConsumption {
  const parsed = reportingBodySchema.safeParse(body);
  if (!parsed.success) return {};
  const { model, usage } = parsed.data;
  const respondedModel = model != null ? { respondedModel: model } : {};
  if (usage == null) return respondedModel;
  const consumption: ReportedConsumption = {
    ...respondedModel,
    ...(usage.cost != null && { reportedCostUsd: usage.cost }),
  };
  if (usage.prompt_tokens == null && usage.completion_tokens == null) return consumption;
  const cachedTokens = usage.prompt_tokens_details?.cached_tokens;
  const cacheWriteTokens = usage.prompt_tokens_details?.cache_write_tokens;
  const reasoningTokens = usage.completion_tokens_details?.reasoning_tokens;
  const tokenUsage: TokenUsage = {
    inputTokens: Math.max(
      0,
      (usage.prompt_tokens ?? 0) - (cachedTokens ?? 0) - (cacheWriteTokens ?? 0),
    ),
    outputTokens: usage.completion_tokens ?? 0,
    ...(cachedTokens != null && { cacheReadInputTokens: cachedTokens }),
    ...(cacheWriteTokens != null && { cacheCreationInputTokens: cacheWriteTokens }),
    ...(reasoningTokens != null && { reasoningTokens }),
  };
  return { ...consumption, usage: tokenUsage };
}

function sha256Hex(data: string | Uint8Array, length: number): string {
  return createHash("sha256").update(data).digest("hex").slice(0, length);
}

function hashableBodyOf(body: RequestInit["body"]): string | Uint8Array | undefined {
  if (body == null) return "";
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body))
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  return undefined;
}

// promptVersion covers the shape of the request (its top-level keys), inputHash the whole body.
// A body that cannot be hashed (FormData, Blob, stream) hashes the call id instead, so it never
// looks like a repetition of another call.
export function fingerprintOf(
  tenantId: string,
  callId: string,
  rawBody: RequestInit["body"],
  parsedBody: Record<string, unknown> | undefined,
) {
  const shape = parsedBody === undefined ? [] : Object.keys(parsedBody).sort(compareByCodepoint);
  return {
    promptVersion: sha256Hex(JSON.stringify(shape), 12),
    inputHash: tenantSaltedDigest(tenantId, hashableBodyOf(rawBody) ?? callId, 16),
  };
}

function isEventStream(response: Response): boolean {
  return response.headers.get("content-type")?.includes("text/event-stream") === true;
}

// Only a single JSON document: ndjson and other streams must not be awaited to their end.
function isJson(response: Response): boolean {
  const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  return type === "application/json" || type?.endsWith("+json") === true;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

// Passes the bytes through untouched and remembers the last usage and model the data lines report.
function tapEventStream(
  body: ReadableStream<Uint8Array>,
  onEnd: (
    outcome: "success" | "aborted" | "error",
    consumption: ReportedConsumption,
    error?: unknown,
  ) => Promise<void>,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let consumption: ReportedConsumption = {};
  let settled = false;
  // After [DONE] the answer is complete, however the transport ends.
  let finished = false;

  // A cancel and a pending read can both end the stream: only the first one records.
  const settle = (outcome: "success" | "aborted" | "error", error?: unknown) => {
    if (settled) return Promise.resolve();
    settled = true;
    if (finished) return onEnd("success", consumption);
    return onEnd(outcome, consumption, error);
  };

  const readLine = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice("data:".length).trim();
    if (data === "[DONE]") finished = true;
    if (data === "" || data === "[DONE]") return;
    const found = consumptionOf(parseJsonSafe<unknown>(data, undefined));
    consumption = {
      ...consumption,
      ...(found.respondedModel !== undefined && { respondedModel: found.respondedModel }),
      ...(found.usage !== undefined && { usage: found.usage }),
      ...(found.reportedCostUsd !== undefined && { reportedCostUsd: found.reportedCostUsd }),
    };
  };
  const readText = (text: string) => {
    pending += text;
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) readLine(line.replace(/\r$/, ""));
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (settled) return;
        if (done) {
          readText(decoder.decode());
          readLine(pending.replace(/\r$/, ""));
          await settle("success");
          controller.close();
          return;
        }
        readText(decoder.decode(value, { stream: true }));
        controller.enqueue(value);
      } catch (error) {
        if (settled) return;
        await settle(isAbortError(error) ? "aborted" : "error", error);
        controller.error(error);
      }
    },
    async cancel(reason) {
      const recording = settle("aborted");
      await reader.cancel(reason).catch(() => {});
      await recording;
    },
  });
}

export type ConnectionFetchRecorder = {
  /** Returns the response the caller gets: the same bytes, with the call recorded on the way. */
  recordResponse(response: Response): Promise<Response>;
  recordFailure(error: unknown): Promise<void>;
};

export function connectionFetchRecorder(
  ctx: ProvenanceContext,
  meta: AiCallMeta,
  rawBody: RequestInit["body"],
  parsedBody: Record<string, unknown> | undefined,
): ConnectionFetchRecorder {
  const callId = generateId();
  const runId = currentAiRunId() ?? callId;
  const fingerprint = fingerprintOf(meta.tenantId, callId, rawBody, parsedBody);
  const startedAt = performance.now();
  const record = (outcome: ConnectionFetchOutcome) =>
    recordConnectionFetchCall(
      ctx,
      meta,
      callId,
      runId,
      fingerprint,
      Math.round(performance.now() - startedAt),
      outcome,
    );

  return {
    recordFailure: (error) =>
      record(isAbortError(error) ? { kind: "aborted" } : { kind: "error", error }),
    async recordResponse(response) {
      if (!response.ok) {
        await record({ kind: "http-error", httpStatus: response.status });
        return response;
      }
      if (isEventStream(response) && response.body !== null) {
        const body = tapEventStream(response.body, (kind, consumption, error) =>
          kind === "error"
            ? record({ kind, error })
            : record({ kind, streamed: true, ...consumption }),
        );
        return new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }
      let consumption: ReportedConsumption = {};
      if (isJson(response)) {
        try {
          consumption = consumptionOf(await response.clone().json());
        } catch {
          // skip: a body that is no JSON is recorded without usage
        }
      }
      await record({ kind: "success", ...consumption });
      return response;
    },
  };
}
