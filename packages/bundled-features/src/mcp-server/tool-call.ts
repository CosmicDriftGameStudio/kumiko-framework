import { createHash, randomUUID } from "node:crypto";
import { assertPayloadDepthAllowed } from "@cosmicdrift/kumiko-framework/api";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { McpOutcome } from "@cosmicdrift/kumiko-framework/observability";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import type { Context } from "hono";
import {
  dispatchToolCall,
  maxRowsOfToolCall,
  type ToolCatalog,
  type ToolDefinition,
  type ToolDispatchDescriptor,
} from "../agent-tools/index.ts";
import type { RowReservation } from "../audit/index.ts";
import { JSON_RPC_ERRORS, MCP_ERROR_CODES, MCP_IDEMPOTENCY_HEADER } from "./constants.ts";
import { stripPii } from "./pii.ts";
import { qnsOfTool } from "./policy.ts";
import {
  type Handled,
  isJsonObject,
  type Json,
  jsonResponse,
  METHOD_TOOLS_CALL,
  type RpcId,
  rpcError,
  rpcFailure,
  toolResult,
} from "./rpc.ts";
import { log, type McpRuntime } from "./runtime.ts";

type PreparedCall = {
  toolName: string;
  rawArgs: Json;
  descriptor: ToolDispatchDescriptor;
  restricted: ToolCatalog;
};

// Every array element at any depth is a row; a result without arrays is one row. Counting the whole
// tree keeps an own query handler from hiding rows under a key the count does not know.
function arrayElementsIn(data: unknown): number {
  if (Array.isArray(data)) {
    return data.reduce<number>((sum, element) => sum + 1 + arrayElementsIn(element), 0);
  }
  if (isJsonObject(data)) {
    return Object.values(data).reduce<number>((sum, value) => sum + arrayElementsIn(value), 0);
  }
  return 0;
}

function writeAcknowledgement(data: unknown): Json {
  if (!isJsonObject(data)) return {};
  return {
    ...(data["id"] !== undefined && { id: data["id"] }),
    ...(data["version"] !== undefined && { version: data["version"] }),
  };
}

function rowCountOf(data: unknown): number {
  if (data === null || data === undefined) return 0;
  return Math.max(1, arrayElementsIn(data));
}

async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => compareByCodepoint(a, b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

// Only an identical call (same tool, same arguments, any key order) may replay under one Idempotency-Key.
function callFingerprint(toolName: string, args: Json): string {
  return createHash("sha256")
    .update(`${toolName}\n${canonicalJson(args)}`)
    .digest("hex")
    .slice(0, 16);
}

function loggableArgKeys(input: Json, tool: ToolDefinition | undefined): string[] {
  const properties = tool?.inputSchema["properties"];
  if (!isJsonObject(properties)) return [];
  return Object.keys(input)
    .filter((key) => Object.hasOwn(properties, key))
    .slice(0, 20)
    .map((key) => key.slice(0, 64));
}

function failureOutcome(code: string | undefined): McpOutcome {
  if (code === "invalid_tool_call") return "invalid";
  if (code === "access_denied" || code === "forbidden") return "denied";
  return "tool_error";
}

async function prepareToolCall(
  runtime: McpRuntime,
  user: SessionUser,
  id: RpcId,
  params: Json,
): Promise<PreparedCall | Handled> {
  const name = params["name"];
  const rawArgs = params["arguments"] ?? {};
  if (typeof name !== "string" || !isJsonObject(rawArgs)) {
    return rpcFailure(
      id,
      "",
      "invalid",
      rpcError(
        JSON_RPC_ERRORS.invalidParams,
        "tools/call needs a string name and an object arguments",
      ),
    );
  }
  const full = runtime.fullCatalogFor(user.roles);
  const restricted = runtime.restrictedFor(user, full);
  const descriptor = restricted.dispatchTable.get(name);
  if (descriptor === undefined) {
    // Only a tool the app exposes over MCP but the token scope leaves out is a scope denial; a tool
    // the app keeps off MCP (e.g. generatedTools: false) is plain unknown.
    const hidden = runtime.unscopedFor(full).dispatchTable.has(name);
    if (hidden) await runtime.reject(user, "scope", name);
    return rpcFailure(
      id,
      hidden ? name : "",
      hidden ? "denied" : "unknown_tool",
      rpcError(
        JSON_RPC_ERRORS.invalidParams,
        `Unknown tool "${name}"`,
        MCP_ERROR_CODES.unknownTool,
      ),
    );
  }
  try {
    assertPayloadDepthAllowed(rawArgs);
  } catch {
    return rpcFailure(
      id,
      name,
      "invalid",
      rpcError(JSON_RPC_ERRORS.invalidParams, "arguments are nested too deep"),
    );
  }
  return { toolName: name, rawArgs, descriptor, restricted };
}

// Returns the finished 429 answer instead of a reservation when the budget is used up.
async function reserveRows(
  runtime: McpRuntime,
  user: SessionUser,
  id: RpcId,
  call: PreparedCall,
): Promise<{ reservation: RowReservation } | Handled> {
  const budget = await runtime.checkTokenRowBudget({
    tenantId: user.tenantId,
    userId: user.id,
    reserveRows: maxRowsOfToolCall(call.descriptor, call.rawArgs),
  });
  if (budget.ok) return { reservation: budget.reservation };
  await runtime.reject(user, "budget");
  const retryAfter = Math.max(
    1,
    Math.ceil((budget.resetsAt.epochMilliseconds - Date.now()) / 1000),
  );
  const error = rpcError(
    JSON_RPC_ERRORS.internal,
    "daily row budget used up",
    MCP_ERROR_CODES.budgetExceeded,
  );
  return {
    response: jsonResponse(429, id, { error }, { "retry-after": String(retryAfter) }),
    method: METHOD_TOOLS_CALL,
    tool: call.toolName,
    outcome: "denied",
  };
}

export async function callTool(
  runtime: McpRuntime,
  c: Context,
  user: SessionUser,
  tokenId: string,
  id: RpcId,
  params: Json,
): Promise<Handled> {
  const prepared = await prepareToolCall(runtime, user, id, params);
  if ("response" in prepared) return prepared;
  const reserved = await reserveRows(runtime, user, id, prepared);
  if ("response" in reserved) return reserved;
  try {
    return await executeTool(runtime, c, user, tokenId, id, prepared, reserved.reservation);
  } finally {
    // Normal paths settled with the real row count already; this returns the full reservation
    // when the call threw before it got that far.
    await reserved.reservation.settle(0);
  }
}

async function dispatchWithDeadline(
  runtime: McpRuntime,
  user: SessionUser,
  tokenId: string,
  { toolName, rawArgs, restricted }: PreparedCall,
  idempotencyKey: string | undefined,
) {
  const { deps } = runtime;
  // The JSON-RPC id is client-chosen and restarts at 1 per client; it must never be the key. The key
  // plus a hash of tool and arguments scopes the write id: reusing a key for another call runs it.
  const abort = new AbortController();
  const outcomeOfCall = await withDeadline(
    deps.runWithSignal(abort.signal, () =>
      dispatchToolCall({
        dispatcher: deps.dispatcher,
        user,
        toolName,
        input: rawArgs,
        dispatchTable: restricted.dispatchTable,
        runId: `mcp:${tokenId}`,
        toolCallId:
          idempotencyKey === undefined
            ? randomUUID()
            : `${idempotencyKey}:${callFingerprint(toolName, rawArgs)}`,
        log,
        channel: "mcp",
      }),
    ),
    runtime.callDeadlineMs,
  );
  if (outcomeOfCall === "timeout") abort.abort();
  return outcomeOfCall;
}

async function executeTool(
  runtime: McpRuntime,
  c: Context,
  user: SessionUser,
  tokenId: string,
  id: RpcId,
  prepared: PreparedCall,
  reservation: RowReservation,
): Promise<Handled> {
  const { toolName, rawArgs, descriptor, restricted } = prepared;
  const started = performance.now();
  const idempotencyKey = c.req.header(MCP_IDEMPOTENCY_HEADER);
  const outcomeOfCall = await dispatchWithDeadline(
    runtime,
    user,
    tokenId,
    prepared,
    idempotencyKey,
  );
  const durationMs = performance.now() - started;
  const isWrite = descriptor.kind === "server" && descriptor.op === "write";
  const audit = (rowCount: number, ok: boolean): Promise<void> =>
    runtime.recordTokenAccess({
      tenantId: user.tenantId,
      userId: user.id,
      tokenId,
      // Only catalog names and schema keys reach the log; client text would hit the
      // accessLogEntrySchema limits (64 chars, 20 keys) and the entry would be dropped.
      action: (qnsOfTool(descriptor)[0] ?? toolName).slice(0, 64),
      argKeys: loggableArgKeys(
        rawArgs,
        restricted.tools.find((t) => t.name === toolName),
      ),
      rowCount,
      durationMs,
      outcome: ok ? "ok" : "error",
      reservation,
    });

  const resultError = async (outcome: McpOutcome, text: string): Promise<Handled> => {
    await audit(0, false);
    return toolResult(id, toolName, outcome, text);
  };

  if (outcomeOfCall === "timeout") {
    await audit(0, false);
    const exceeded = `Tool call exceeded ${runtime.callDeadlineMs / 1000} s`;
    const error = rpcError(
      JSON_RPC_ERRORS.timeout,
      isWrite && idempotencyKey === undefined
        ? `${exceeded}. The outcome is unknown: check before retrying, or send an Idempotency-Key so a retry cannot run twice.`
        : exceeded,
      MCP_ERROR_CODES.timeout,
    );
    return rpcFailure(id, toolName, "timeout", error);
  }
  if (!outcomeOfCall.ok) {
    const { code, error, retryable } = outcomeOfCall;
    const text = JSON.stringify({ code, error, ...(retryable && { retryable: true }) });
    return resultError(failureOutcome(code), text);
  }
  const data = stripPii(outcomeOfCall.data, runtime.pii);
  if (isWrite) {
    // The write is committed: no size or budget check may turn it into an error now (a retry
    // without Idempotency-Key would duplicate it). The caller reads the record back with get_*.
    await audit(1, true);
    return toolResult(id, toolName, "ok", JSON.stringify(writeAcknowledgement(data)));
  }
  const text = JSON.stringify(data) ?? "null";
  if (Buffer.byteLength(text) > runtime.maxResultBytes) {
    const tooLarge = {
      code: MCP_ERROR_CODES.resultTooLarge,
      error:
        "The result is larger than 1 MiB. Ask for a smaller page: lower limit (at most 200) or narrower filters.",
    };
    return resultError("tool_error", JSON.stringify(tooLarge));
  }
  const returnedRows = rowCountOf(data);
  if (!(await reservation.fits(returnedRows))) {
    const overBudget = {
      code: MCP_ERROR_CODES.budgetExceeded,
      error: "The result exceeds the daily row budget of this token. Ask for fewer rows.",
    };
    return resultError("tool_error", JSON.stringify(overBudget));
  }
  await audit(returnedRows, true);
  return toolResult(id, toolName, "ok", text);
}
