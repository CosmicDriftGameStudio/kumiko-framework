import type { SessionUser, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { isKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import {
  type AgentToolCallChannel,
  runAsAgentToolCallEntry,
} from "@cosmicdrift/kumiko-framework/internal/request-context";
import { createFallbackLogger, type Logger } from "@cosmicdrift/kumiko-framework/logging";
import { isOneOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { FILTER_OPS, isRecord } from "./filter-ops.ts";
import type { ToolDispatchDescriptor } from "./types.ts";

/** Narrow view of `Dispatcher` (packages/framework/src/pipeline/dispatcher.ts) — kept out of
 *  `ToolDispatchDescriptor`'s reach and small enough for tests to build a plain object instead
 *  of a real Dispatcher. `write` reaches the real `<entity>:write` / write-handler pipeline with
 *  the same permission checks as an HTTP write; `requestId` is forwarded through to the
 *  Redis-backed IdempotencyGuard (tenantId+userId+requestId keyed), so it — not
 *  `event.metadata.idempotencyKey`, a different lower layer — is the correct idempotency
 *  channel for a tool call that might be retried by the agent runtime. */
export type ToolDispatcher = {
  query(type: string, payload: unknown, user: SessionUser): Promise<unknown>;
  write(
    type: string,
    payload: unknown,
    user: SessionUser,
    requestId?: string,
  ): Promise<WriteResult>;
};

export type ToolCallResult =
  | { readonly ok: true; readonly data: unknown }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly retryable?: boolean;
      readonly retryAfterSeconds?: number;
    };

export type ToolCallRequest = {
  readonly dispatcher: ToolDispatcher;
  /** The real SessionUser of the caller. Never systemQuery/createSystemUser/
   *  createAnonymousUser — those drop the caller's identity and with it every
   *  tenant, ownership and field-level check. */
  readonly user: SessionUser;
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>;
  /** Idempotency scope: `${runId}:${toolCallId}` becomes the write requestId. */
  readonly runId: string;
  readonly toolCallId: string;
  /** Receives the cause of unexpected (5xx) failures, which the tool result never carries. */
  readonly log?: Pick<Logger, "error">;
  /** Stamped on every event the call writes. The MCP route passes "mcp"; defaults to "agent". */
  readonly channel?: AgentToolCallChannel;
};

type ToolFailure = {
  readonly code: string;
  readonly httpStatus: number;
  readonly message: string;
  readonly retryAfterSeconds: number | undefined;
};

type FailureClassifier = (failure: ToolFailure, cause: unknown) => ToolCallResult;

export const TOOL_CALL_ERROR_CODES = {
  invalidToolCall: "invalid_tool_call",
  unknownTool: "unknown_tool",
} as const;

type ToolCallFailure = Extract<ToolCallResult, { readonly ok: false }>;

function invalidToolCall(error: string): ToolCallFailure {
  return { ok: false, error, code: TOOL_CALL_ERROR_CODES.invalidToolCall };
}

function unknownTool(error: string): ToolCallFailure {
  return { ok: false, error, code: TOOL_CALL_ERROR_CODES.unknownTool };
}

const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR = 500;
const UNEXPECTED_FAILURE_MESSAGE = "Tool failed unexpectedly";
const fallbackLog = createFallbackLogger("agent-tools");

function toolFailureOf(err: unknown): ToolFailure {
  if (isKumikoError(err)) {
    return {
      code: err.code,
      httpStatus: err.httpStatus,
      message: err.message,
      retryAfterSeconds: err.retryAfterSeconds,
    };
  }
  return {
    code: "internal_error",
    httpStatus: HTTP_SERVER_ERROR,
    message: err instanceof Error ? err.message : String(err),
    retryAfterSeconds: undefined,
  };
}

function createFailureClassifier(toolName: string, log: Pick<Logger, "error">): FailureClassifier {
  return (failure, cause) => {
    if (failure.httpStatus === HTTP_TOO_MANY_REQUESTS) {
      return {
        ok: false,
        error: failure.message,
        code: failure.code,
        retryable: true,
        ...(failure.retryAfterSeconds !== undefined && {
          retryAfterSeconds: failure.retryAfterSeconds,
        }),
      };
    }
    if (failure.httpStatus < HTTP_SERVER_ERROR) {
      return { ok: false, error: failure.message, code: failure.code };
    }
    log.error("agent tool call failed unexpectedly", { toolName, code: failure.code, cause });
    return { ok: false, error: UNEXPECTED_FAILURE_MESSAGE, code: failure.code };
  };
}

const SEARCH_RESULT_LIMIT = 10;
const DEFAULT_LIST_LIMIT = 10;
// Also the most rows one MCP call can return: the row budget reserves this much per call.
export const MAX_LIST_LIMIT = 200;
type FilterOp = (typeof FILTER_OPS)[number];

const MAX_CURSOR_LENGTH = 512;
const changedSinceSchema = z.iso.datetime({ offset: true });

// The one place that decides how many rows a list call asks for; the row budget reserves the same number.
function listLimitOf(input: Readonly<Record<string, unknown>>): number {
  const rawLimit = input["limit"];
  // A non-integer limit is an invalid call, but the reservation is taken first, so it must be a whole number.
  const limitValue =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.ceil(rawLimit)
      : DEFAULT_LIST_LIMIT;
  return Math.min(Math.max(limitValue, 1), MAX_LIST_LIMIT);
}

/** The most rows this call can return, for the row-budget reservation. */
export function maxRowsOfToolCall(
  descriptor: ToolDispatchDescriptor,
  input: Readonly<Record<string, unknown>>,
): number {
  switch (descriptor.kind) {
    case "search":
    case "findBy":
      return SEARCH_RESULT_LIMIT;
    case "server":
      if (descriptor.op === "write") return 1;
      if (descriptor.detail) return 1;
      return descriptor.list ? listLimitOf(input) : MAX_LIST_LIMIT;
    default:
      return 0;
  }
}

type PayloadResult =
  | { readonly ok: true; readonly value: Readonly<Record<string, unknown>> }
  | ToolCallFailure;

function isFilterOp(value: unknown): value is FilterOp {
  return isOneOf(FILTER_OPS, value);
}

function buildSearchPayload(
  toolName: string,
  toolInput: Readonly<Record<string, unknown>>,
): PayloadResult {
  const query = toolInput["query"];
  if (typeof query !== "string" || query.length === 0) {
    return invalidToolCall(`Tool "${toolName}" requires a non-empty string "query" argument`);
  }
  return { ok: true, value: { search: query, limit: SEARCH_RESULT_LIMIT } };
}

function buildFindByPayload(
  toolName: string,
  fieldName: string,
  toolInput: Readonly<Record<string, unknown>>,
): PayloadResult {
  const value = toolInput[fieldName];
  if (value === undefined) {
    return invalidToolCall(`Tool "${toolName}" requires a "${fieldName}" argument`);
  }
  return {
    ok: true,
    value: { filter: { field: fieldName, op: "eq", value }, limit: SEARCH_RESULT_LIMIT },
  };
}

function validateListFilters(
  filterableFields: readonly string[],
  filters: readonly unknown[],
): { ok: true; value: Array<{ field: string; op: FilterOp; value: unknown }> } | ToolCallFailure {
  const validated: Array<{ field: string; op: FilterOp; value: unknown }> = [];
  for (const entry of filters) {
    if (!isRecord(entry) || typeof entry["field"] !== "string" || !("value" in entry)) {
      return invalidToolCall(`Each filter must be { field, op, value }`);
    }
    if (!filterableFields.includes(entry["field"])) {
      return invalidToolCall(`Field "${entry["field"]}" is not filterable on this entity`);
    }
    if (!isFilterOp(entry["op"])) {
      return invalidToolCall(`Unsupported filter operator "${String(entry["op"])}"`);
    }
    validated.push({ field: entry["field"], op: entry["op"], value: entry["value"] });
  }
  return { ok: true, value: validated };
}

/** The incremental-read arguments of `list_<entity>`: `changedSince` (ISO with offset) and the
 *  `cursor` of the previous page. */
function buildListPagingPayload(
  list: { readonly changedSince?: true },
  input: Readonly<Record<string, unknown>>,
): PayloadResult {
  const payload: Record<string, unknown> = {};
  const changedSince = input["changedSince"];
  if (changedSince !== undefined) {
    if (!list.changedSince) return invalidToolCall("This tool has no changedSince argument");
    if (input["sort"] !== undefined) {
      return invalidToolCall(
        `"changedSince" orders by the change time and cannot be combined with "sort"`,
      );
    }
    const parsed = changedSinceSchema.safeParse(changedSince);
    if (!parsed.success) {
      return invalidToolCall(`"changedSince" must be an ISO timestamp with a UTC offset`);
    }
    payload["changedSince"] = parsed.data;
  }

  const cursor = input["cursor"];
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH) {
      return invalidToolCall(`"cursor" must be the nextCursor of the previous page`);
    }
    payload["cursor"] = cursor;
  }

  return { ok: true, value: payload };
}

/** Builds the `entityListSchema` payload for `list_<entity>`, validating `filters` against the
 *  catalog's per-entity allowlist. The allowlist keeps the model from probing non-filterable /
 *  access-restricted columns through an arbitrary WHERE clause — rejecting here is an error
 *  contract, not a passthrough to the executor. */
function buildEntityListPayload(
  list: {
    readonly searchableFields: readonly string[];
    readonly filterableFields: readonly string[];
    readonly changedSince?: true;
  },
  input: Readonly<Record<string, unknown>>,
): PayloadResult {
  const payload: Record<string, unknown> = { totalCount: true };

  const search = input["search"];
  if (search !== undefined) {
    if (typeof search !== "string") {
      return invalidToolCall(`"search" must be a string`);
    }
    if (list.searchableFields.length === 0) {
      return invalidToolCall("This entity has no searchable fields");
    }
    payload["search"] = search;
  }

  const filters = input["filters"];
  if (filters !== undefined) {
    if (!Array.isArray(filters)) {
      return invalidToolCall(`"filters" must be an array`);
    }
    const validated = validateListFilters(list.filterableFields, filters);
    if (!validated.ok) return validated;
    if (validated.value.length > 0) payload["filters"] = validated.value;
  }

  const paging = buildListPagingPayload(list, input);
  if (!paging.ok) return paging;
  Object.assign(payload, paging.value);

  const limit = input["limit"];
  if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit))) {
    return invalidToolCall(`"limit" must be an integer`);
  }
  payload["limit"] = listLimitOf(input);

  return { ok: true, value: payload };
}

/** Pulls only `id`/`version` off a write result — from the top level, falling back to the
 *  nested `data` projection (the real create/update shape is `{ id, data: <projection>, changes,
 *  previous, ... }`, with `version` living on the projection, not the top level). Never returns
 *  the projection itself or any other field: this is the fallback path for when there is no
 *  detail handler to re-read through, so nothing here has passed the field-level read filter. */
function extractIdAndVersion(data: unknown): { id?: string; version?: number } {
  if (!isRecord(data)) return {};
  const nested = isRecord(data["data"]) ? data["data"] : undefined;
  const id =
    typeof data["id"] === "string"
      ? data["id"]
      : typeof nested?.["id"] === "string"
        ? nested["id"]
        : undefined;
  const version =
    typeof data["version"] === "number"
      ? data["version"]
      : typeof nested?.["version"] === "number"
        ? nested["version"]
        : undefined;
  return { ...(id !== undefined && { id }), ...(version !== undefined && { version }) };
}

async function dispatchSearch(
  descriptor: Extract<ToolDispatchDescriptor, { kind: "search" }>,
  dispatcher: ToolDispatcher,
  user: SessionUser,
  toolName: string,
  input: Readonly<Record<string, unknown>>,
): Promise<ToolCallResult> {
  const payload = buildSearchPayload(toolName, input);
  if (!payload.ok) return payload;
  const data = await dispatcher.query(descriptor.qn, payload.value, user);
  return { ok: true, data };
}

async function dispatchFindBy(
  descriptor: Extract<ToolDispatchDescriptor, { kind: "findBy" }>,
  dispatcher: ToolDispatcher,
  user: SessionUser,
  toolName: string,
  input: Readonly<Record<string, unknown>>,
): Promise<ToolCallResult> {
  const payload = buildFindByPayload(toolName, descriptor.fieldName, input);
  if (!payload.ok) return payload;
  const data = await dispatcher.query(descriptor.qn, payload.value, user);
  return { ok: true, data };
}

async function dispatchServerQuery(
  descriptor: Extract<ToolDispatchDescriptor, { kind: "server"; op: "query" }>,
  dispatcher: ToolDispatcher,
  user: SessionUser,
  input: Readonly<Record<string, unknown>>,
): Promise<ToolCallResult> {
  if (descriptor.detail) {
    const id = input["id"];
    if (typeof id !== "string" || id.length === 0) {
      return invalidToolCall(`This tool requires a non-empty string "id" argument`);
    }
    const data = await dispatcher.query(descriptor.qn, { id }, user);
    return { ok: true, data };
  }

  if (descriptor.list) {
    const payload = buildEntityListPayload(descriptor.list, input);
    if (!payload.ok) return payload;
    const data = await dispatcher.query(descriptor.qn, payload.value, user);
    return { ok: true, data };
  }

  const data = await dispatcher.query(descriptor.qn, input, user);
  return { ok: true, data };
}

/** Runs a write tool call with a run-scoped idempotency key, passing the model's `version` through untouched so optimistic locking holds, and on success re-reads through the detail handler so the returned data goes through the field-level read filter (the raw write result does not). */
async function dispatchServerWrite(
  descriptor: Extract<ToolDispatchDescriptor, { kind: "server"; op: "write" }>,
  dispatcher: ToolDispatcher,
  user: SessionUser,
  input: Readonly<Record<string, unknown>>,
  runId: string,
  toolCallId: string,
  classifyFailure: FailureClassifier,
): Promise<ToolCallResult> {
  const requestId = `${runId}:${toolCallId}`;
  const result = await dispatcher.write(descriptor.qn, input, user, requestId);

  if (!result.isSuccess) {
    return classifyFailure(
      {
        code: result.error.code,
        httpStatus: result.error.httpStatus,
        message: result.error.message,
        retryAfterSeconds: result.error.retryAfterSeconds,
      },
      result.error,
    );
  }

  const { id, version } = extractIdAndVersion(result.data);
  const scalars = { ...(id !== undefined && { id }), ...(version !== undefined && { version }) };

  if (descriptor.detailQn && id !== undefined) {
    try {
      const data = await dispatcher.query(descriptor.detailQn, { id }, user);
      return { ok: true, data };
    } catch {
      return { ok: true, data: scalars };
    }
  }

  return { ok: true, data: scalars };
}

function dispatchClientNavigate(
  descriptor: Extract<ToolDispatchDescriptor, { kind: "client"; op: "navigate" }>,
  input: Readonly<Record<string, unknown>>,
): ToolCallResult {
  const entity = input["entity"];
  if (typeof entity === "string") {
    const screenId = descriptor.entityScreens.get(entity);
    if (!screenId) return invalidToolCall(`Unknown entity "${entity}" for navigation`);
    const id = input["id"];
    if (typeof id !== "string" || id.length === 0) {
      return invalidToolCall(`Navigating to "${entity}" requires a non-empty string "id"`);
    }
    return { ok: true, data: { kind: "navigate", screenId, params: { id } } };
  }

  const screenId = input["screenId"];
  if (typeof screenId === "string") {
    if (!descriptor.screenIds.has(screenId)) {
      return invalidToolCall(`Unknown screen "${screenId}"`);
    }
    const params = input["params"];
    if (params !== undefined) {
      if (!isRecord(params) || Object.values(params).some((value) => typeof value !== "string")) {
        return invalidToolCall(`"params" must be an object of string values`);
      }
      return { ok: true, data: { kind: "navigate", screenId, params } };
    }
    return { ok: true, data: { kind: "navigate", screenId, params: {} } };
  }

  return invalidToolCall(`navigate requires either { entity, id } or { screenId }`);
}

function dispatchClientOpenForm(
  descriptor: Extract<ToolDispatchDescriptor, { kind: "client"; op: "open_form" }>,
  input: Readonly<Record<string, unknown>>,
): ToolCallResult {
  const handlerQn = input["handlerQn"];
  if (typeof handlerQn !== "string") {
    return invalidToolCall(`open_form requires a string "handlerQn" argument`);
  }
  const screenId = descriptor.formScreens.get(handlerQn);
  if (!screenId) return invalidToolCall(`No form screen mounted for handler "${handlerQn}"`);
  return {
    ok: true,
    data: { kind: "open_form", screenId, handlerQn, prefill: input["prefill"] ?? {} },
  };
}

type AskUserOption = string | { readonly label: string; readonly preview?: string };

function isAskUserOption(value: unknown): value is AskUserOption {
  if (typeof value === "string") return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const preview = propertyOf(value, "preview");
  return (
    typeof propertyOf(value, "label") === "string" &&
    (preview === undefined || typeof preview === "string")
  );
}

function isAskUserOptions(value: unknown): value is readonly AskUserOption[] {
  return Array.isArray(value) && value.every(isAskUserOption);
}

function dispatchClientAskUser(input: Readonly<Record<string, unknown>>): ToolCallResult {
  const question = input["question"];
  if (typeof question !== "string" || question.length === 0) {
    return invalidToolCall(`ask_user requires a non-empty string "question" argument`);
  }
  const options = input["options"];
  if (options === undefined) {
    return { ok: true, data: { kind: "ask_user", question } };
  }
  if (!isAskUserOptions(options)) {
    return invalidToolCall(
      `ask_user "options" argument must be an array of strings or { label, preview? } objects`,
    );
  }
  return { ok: true, data: { kind: "ask_user", question, options } };
}

function dispatchClient(
  descriptor: Extract<ToolDispatchDescriptor, { kind: "client" }>,
  input: Readonly<Record<string, unknown>>,
): ToolCallResult {
  switch (descriptor.op) {
    case "navigate":
      return dispatchClientNavigate(descriptor, input);
    case "open_form":
      return dispatchClientOpenForm(descriptor, input);
    case "ask_user":
      return dispatchClientAskUser(input);
    default: {
      const exhaustiveCheck: never = descriptor;
      return exhaustiveCheck;
    }
  }
}

/** Executes one LLM-issued tool call. Never throws: every failure comes back as `{ ok: false }`
 *  so the agent loop can feed the error back to the model instead of crashing.
 *  Every failure carries a `code`: the handler's own code for handler and dispatcher failures
 *  (429 adds `retryable`), `invalid_tool_call` for bad arguments and `unknown_tool` for a tool
 *  that is not in the table. Client errors (< 500) keep their message, server failures (>= 500,
 *  unknown throws) are logged and returned as a generic message.
 *  `request.user` must be the caller's real identity: server-kind tools run through the same
 *  permission-checked pipeline as an HTTP request. */
export async function dispatchToolCall(request: ToolCallRequest): Promise<ToolCallResult> {
  const { dispatcher, user, toolName, input, dispatchTable, runId, toolCallId, channel } = request;
  const classifyFailure = createFailureClassifier(toolName, request.log ?? fallbackLog);
  const descriptor = dispatchTable.get(toolName);
  if (!descriptor) {
    return unknownTool(`Unknown tool "${toolName}"`);
  }

  try {
    return await runAsAgentToolCallEntry(async () => {
      switch (descriptor.kind) {
        case "search":
          return await dispatchSearch(descriptor, dispatcher, user, toolName, input);
        case "findBy":
          return await dispatchFindBy(descriptor, dispatcher, user, toolName, input);
        case "client":
          return dispatchClient(descriptor, input);
        case "server":
          return descriptor.op === "query"
            ? await dispatchServerQuery(descriptor, dispatcher, user, input)
            : await dispatchServerWrite(
                descriptor,
                dispatcher,
                user,
                input,
                runId,
                toolCallId,
                classifyFailure,
              );
      }
    }, channel);
  } catch (err) {
    return classifyFailure(toolFailureOf(err), err);
  }
}
