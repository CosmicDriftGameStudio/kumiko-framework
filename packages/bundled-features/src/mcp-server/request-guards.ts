import { assertPayloadDepthAllowed, isOriginAllowed } from "@cosmicdrift/kumiko-framework/api";
import { isFeatureEnabledForTenant, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { Context } from "hono";
import { isMcpEnabledFor } from "../audit/index.ts";
import {
  JSON_RPC_ERRORS,
  MCP_ERROR_CODES,
  MCP_IDEMPOTENCY_HEADER,
  MCP_PROTOCOL_VERSION_HEADER,
  MCP_PROTOCOL_VERSIONS,
} from "./constants.ts";
import {
  fail,
  type Handled,
  isJsonObject,
  isSupportedVersion,
  type Json,
  rpcError,
} from "./rpc.ts";
import type { McpRuntime } from "./runtime.ts";

const invalid = (message: string): Handled =>
  fail(400, null, rpcError(JSON_RPC_ERRORS.invalidRequest, message), "invalid");

// The cookie/CSRF guards only cover cookie sessions, so a bearer request with a foreign
// Origin reaches here unchecked. Browsers always send Origin; MCP clients do not.
export async function refuseForeignOrigin(
  runtime: McpRuntime,
  c: Context,
  user: SessionUser,
): Promise<Handled | null> {
  const origin = c.req.header("origin");
  if (origin === undefined || isOriginAllowed(origin, runtime.originAllowlist)) return null;
  await runtime.reject(user, "origin");
  const error = rpcError(
    JSON_RPC_ERRORS.invalidRequest,
    "Origin not allowed",
    MCP_ERROR_CODES.originNotAllowed,
  );
  return fail(403, null, error, "denied");
}

export async function refuseDisabledFeature(
  runtime: McpRuntime,
  user: SessionUser,
): Promise<Handled | null> {
  const { effectiveFeatures } = runtime.deps;
  if (effectiveFeatures === undefined) return null;
  const mcpEnabled = await isMcpEnabledFor((feature) =>
    isFeatureEnabledForTenant(effectiveFeatures, user.tenantId, feature),
  );
  if (mcpEnabled) return null;
  await runtime.reject(user, "feature_disabled");
  const error = rpcError(
    JSON_RPC_ERRORS.invalidRequest,
    "MCP is not enabled for this tenant",
    MCP_ERROR_CODES.featureDisabled,
  );
  return fail(403, null, error, "feature_disabled");
}

export function refuseBadHeaders(c: Context): Handled | null {
  const versionHeader = c.req.header(MCP_PROTOCOL_VERSION_HEADER);
  if (versionHeader !== undefined && !isSupportedVersion(versionHeader)) {
    return invalid(
      `Unsupported MCP-Protocol-Version "${versionHeader}"; supported: ${MCP_PROTOCOL_VERSIONS.join(", ")}`,
    );
  }
  const idempotencyKey = c.req.header(MCP_IDEMPOTENCY_HEADER);
  if (idempotencyKey !== undefined && !/^[\x21-\x7e]{1,128}$/.test(idempotencyKey)) {
    return invalid("Idempotency-Key must be 1 to 128 printable ASCII characters");
  }
  return null;
}

export async function parseRequest(c: Context): Promise<{ body: Json } | { failed: Handled }> {
  let body: unknown;
  try {
    body = JSON.parse(await c.req.text());
  } catch {
    return { failed: fail(400, null, rpcError(JSON_RPC_ERRORS.parse, "Parse error"), "invalid") };
  }
  if (Array.isArray(body)) {
    return { failed: invalid("Batches are not supported: send one call per request") };
  }
  if (!isJsonObject(body) || body["jsonrpc"] !== "2.0" || typeof body["method"] !== "string") {
    return { failed: invalid("Invalid request") };
  }
  try {
    assertPayloadDepthAllowed(body);
  } catch {
    return { failed: invalid("Request is nested too deep") };
  }
  return { body };
}
