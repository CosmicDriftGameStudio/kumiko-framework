import {
  type AuthRoutesConfig,
  createInMemoryLoginRateLimiter,
} from "@cosmicdrift/kumiko-framework/api";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type {
  FeatureDefinition,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { TestStack, TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { storedAccount } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { accessLogTable, createAuditFeature, createTokenAudit } from "../../audit/index.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import {
  createPersonalAccessTokensFeature,
  type PatKind,
  type PatScopeConfig,
} from "../../personal-access-tokens/index.ts";
import { apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers } from "../../personal-access-tokens/web/constants.ts";
import { configContext } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createMcpServerFeature } from "../feature.ts";
import type { McpServerOptions } from "../options.ts";

export const ORIGIN = "https://app.example.com";
export const CALLS_PER_MINUTE = 120;

type McpApp = Omit<TestStackOptions, "features" | "extraContext" | "authConfig"> & {
  readonly features?: readonly FeatureDefinition[];
  readonly tokenKinds?: readonly PatKind[];
  readonly scopes?: PatScopeConfig;
  readonly mcp?: McpServerOptions;
  /** The feature that is off for a tenant; read on every request. */
  readonly switchedOff?: ReadonlyMap<TenantId, string>;
  readonly authConfig?: Partial<AuthRoutesConfig>;
};

export const tokenAuditOf = (stack: TestStack, redis = stack.redis.redis) =>
  createTokenAudit({ db: stack.unscopedDb, redis, meter: stack.observability.meter });

/** An app with access tokens and /api/mcp, its token refusals logged as in production. */
export function mcpApp(getStack: () => TestStack, app: McpApp = {}): TestStackOptions {
  const { tokenKinds: kinds = ["api", "mcp"], scopes = {}, mcp, switchedOff, ...options } = app;
  const features = [
    ...identityFeatures(),
    createAuthEmailPasswordFeature(),
    createSessionsFeature(),
    createPersonalAccessTokensFeature({ kinds, scopes }),
    createAuthFoundationFeature(),
    createAgentToolsFeature(),
    createAuditFeature(),
    ...(app.features ?? []),
    createMcpServerFeature(mcp),
  ];
  const effectiveFeatures = (tenantId: TenantId) =>
    new Set(features.map(({ name }) => name).filter((name) => name !== switchedOff?.get(tenantId)));
  return {
    ...options,
    features,
    extraContext: configContext(),
    effectiveFeatures,
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      tokenVerifier: (raw) => {
        const { db, redis, registry } = getStack();
        const { logTokenRefusal: onTokenRefused } = tokenAuditOf(getStack());
        const deps = { db, redis: redis.redis, registry, effectiveFeatures, onTokenRefused };
        return resolveTokenVerifier(deps, raw);
      },
      patRateLimiter: createInMemoryLoginRateLimiter(CALLS_PER_MINUTE, 60_000),
      onPatRejected: (refusal) => tokenAuditOf(getStack()).logPatRejection(refusal),
      ...app.authConfig,
    },
  };
}

type Headers = Record<string, string>;
type Token = { readonly token: string; readonly id: string };
type RpcAnswer = {
  readonly error?: { code: number; message: string; data: { code: string } };
  readonly result?: Record<string, unknown> & {
    readonly isError?: boolean;
    readonly tools?: { name: string }[];
    readonly content?: { text: string }[];
    readonly contents?: { text: string }[];
  };
};
type LogRow = {
  readonly tenantId: TenantId;
  readonly action: string;
  readonly details: {
    readonly tool?: string;
    readonly reason?: string;
    readonly rowCount?: number;
  };
};
export type ToolData = {
  readonly code?: string;
  readonly rows?: { id: string; title: string }[];
  readonly nextCursor?: string | null;
};

/** The people who mint tokens, and what a client sends with one. */
export function mcpClient(stack: TestStack) {
  const post = async (path: string, token: string | undefined, body: unknown, headers?: Headers) =>
    stack.app.request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: JSON.stringify(body),
    });

  const rpcResponse = (
    token: string | undefined,
    method: string,
    params?: object,
    headers?: Headers,
  ) => post("/api/mcp", token, { jsonrpc: "2.0", id: 1, method, params }, headers);

  async function rpc(token: string, method: string, params?: object, headers?: Headers) {
    const response = await rpcResponse(token, method, params, headers);
    const answer: RpcAnswer = await response.json();
    return { status: response.status, ...answer };
  }

  /** A signed-in user, in a tenant of their own unless one is given. */
  async function person(tenantId: TenantId = crypto.randomUUID()): Promise<SessionUser> {
    const { id, roles } = await storedAccount(stack, { tenants: [tenantId] });
    return { id, tenantId, roles, signedInAt: Math.floor(Date.now() / 1000) };
  }

  const mint = (owner: SessionUser, scopes: readonly string[], kind: PatKind = "mcp") =>
    stack.http.writeOk<Token>(PatHandlers.create, { name: "t", scopes, kind }, owner);

  /** The access log of a token, oldest first. */
  const accessLog = (subjectId: string) =>
    selectMany<LogRow>(stack.db, accessLogTable, { subjectId }, { orderBy: { col: "occurredAt" } });

  return {
    post,
    rpcResponse,
    rpc,
    ping: (token?: string, headers?: Headers) => rpcResponse(token, "ping", undefined, headers),
    person,
    mint,
    expire: ({ id }: Token) => {
      const expiresAt = Temporal.Now.instant().subtract({ hours: 1 });
      return updateMany(stack.db, apiTokenTable, { expiresAt }, { id });
    },
    accessLog,
    /** Why calls of a token were refused; a repeated reason is logged once a minute. */
    refusals: async (tokenId: string) =>
      (await accessLog(tokenId))
        .filter(({ action }) => action === "rejected")
        .map(({ details }) => details),
    /** An MCP token with its owner. */
    async tokenFor(...scopes: string[]) {
      const owner = await person();
      return { owner, ...(await mint(owner, scopes)) };
    },
    toolNames: async (token: string) =>
      (await rpc(token, "tools/list")).result?.tools?.map(({ name }) => name),
    /** The answer of a tool, its JSON text parsed into `data`. */
    async call(token: string, name: string, args: object = {}, headers?: Headers) {
      const answer = await rpc(token, "tools/call", { name, arguments: args }, headers);
      const { status, error, result } = answer;
      const text = result?.content?.[0]?.text ?? "{}";
      const data: ToolData = JSON.parse(text);
      return { status, error, isError: result?.isError, data, text };
    },
  };
}
