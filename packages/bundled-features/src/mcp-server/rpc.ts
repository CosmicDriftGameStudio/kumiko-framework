import type { McpOutcome } from "@cosmicdrift/kumiko-framework/observability";
import { MCP_PROTOCOL_VERSIONS } from "./constants.ts";

export type RpcId = string | number | null;
export type Json = Record<string, unknown>;

export type Handled = {
  readonly response: Response;
  readonly method: string;
  readonly tool: string;
  readonly outcome: McpOutcome;
};

export const METHOD_TOOLS_CALL = "tools/call";

export function isJsonObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isRpcId(value: unknown): value is RpcId {
  return value === null || typeof value === "string" || typeof value === "number";
}

export function isSupportedVersion(value: string): boolean {
  return MCP_PROTOCOL_VERSIONS.some((version) => version === value);
}

export function rpcError(code: number, message: string, errorCode?: string): Json {
  return { code, message, ...(errorCode !== undefined && { data: { code: errorCode } }) };
}

export function jsonResponse(
  status: number,
  id: RpcId,
  payload: { result: unknown } | { error: Json },
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, ...payload }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function rpcFailure(id: RpcId, tool: string, outcome: McpOutcome, error: Json): Handled {
  return {
    response: jsonResponse(200, id, { error }),
    method: METHOD_TOOLS_CALL,
    tool,
    outcome,
  };
}

export function toolResult(id: RpcId, tool: string, outcome: McpOutcome, text: string): Handled {
  const result = { isError: outcome !== "ok", content: [{ type: "text", text }] };
  return {
    response: jsonResponse(200, id, { result }),
    method: METHOD_TOOLS_CALL,
    tool,
    outcome,
  };
}

export function fail(
  status: number,
  id: RpcId,
  error: Json,
  outcome: McpOutcome,
  method = "invalid",
): Handled {
  return { response: jsonResponse(status, id, { error }), method, tool: "", outcome };
}
