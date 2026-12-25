import { randomBytes } from "node:crypto";
import type { AuthRoutesConfig } from "@cosmicdrift/kumiko-framework/api";
import { fetchOne, insertOne, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type {
  EffectiveFeaturesResolver,
  FeatureDefinition,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createTestEnvelopeCipher,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import {
  type AccountOptions,
  PASSWORD,
  storedAccount,
  storedTenant,
} from "../../__tests__/account-stage.ts";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { createAuditFeature } from "../../audit/index.ts";
import { AuditQueries } from "../../audit/web/constants.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import { createConfigAccessorFactory } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createMcpServerFeature } from "../../mcp-server/index.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createPersonalAccessTokensFeature } from "../feature.ts";
import { mintPatToken } from "../hash.ts";
import type { PersonalAccessTokensOptions } from "../options.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { PAT_FEATURE, PatHandlers, type PatKind, PatQueries } from "../web/constants.ts";
import type { PatScopeConfig } from "../web/scopes.ts";

export { PASSWORD };

const SCOPES: PatScopeConfig = {
  tokens: {
    label: "Tokens",
    read: [
      PatQueries.mine,
      PatQueries.availableScopes,
      PatQueries.adminList,
      AuditQueries.tokenAccess,
      AuditQueries.accessLog,
    ],
    write: [
      PatHandlers.revoke,
      PatHandlers.adminRevoke,
      PatHandlers.adminRevokeAll,
      PatHandlers.create,
    ],
  },
};

export const nowSeconds = () => Math.floor(Date.now() / 1000);
/** Creating a token needs a sign-in from the last five minutes. */
export const signedIn = (user: SessionUser): SessionUser => ({ ...user, signedInAt: nowSeconds() });

export type MintedToken = { readonly id: string; readonly token: string; readonly prefix: string };

type OwnToken = {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly status: string;
  readonly expiresAt: string | null;
};

type TokenRow = {
  readonly name: string;
  readonly revokedAt: Temporal.Instant | null;
  readonly lastUsedAt: Temporal.Instant | null;
};

type ContextDeps = Parameters<Extract<TestStackOptions["extraContext"], CallableFunction>>[0];

type StageOptions = Pick<TestStackOptions, "jobs" | "files"> & {
  readonly tokens?: Partial<PersonalAccessTokensOptions>;
  readonly features?: () => FeatureDefinition[];
  readonly context?: (
    deps: ContextDeps,
    configAccessorFactory: ReturnType<typeof createConfigAccessorFactory>,
  ) => Record<string, unknown>;
  readonly auth?: Pick<AuthRoutesConfig, "patRateLimiter">;
};

/** Accounts, sessions, audit and tokens on one stack; the MCP server only where `mcp` is a kind. */
export function tokenStackForSuite(options: StageOptions = {}) {
  const { tokens, features, context, auth, ...stackOptions } = options;
  const switchedOff = new Map<TenantId, Set<string>>();
  let mountedFeatures: string[] = [];

  const effectiveFeatures = (tenantId: TenantId) =>
    new Set(mountedFeatures.filter((name) => !switchedOff.get(tenantId)?.has(name)));
  const turnFeatureOff = (tenantId: TenantId, feature: string) =>
    switchedOff.set(tenantId, new Set([...(switchedOff.get(tenantId) ?? []), feature]));

  const stack = setupTestStackForSuite(() => {
    const configEncryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
    const configResolver = createConfigResolver({ cipher: configEncryption });
    const mounted = [
      ...tenantLifecycleFeatures(),
      createUserFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createAuditFeature(),
      createPersonalAccessTokensFeature({ scopes: SCOPES, ...tokens }),
      ...(tokens?.kinds?.includes("mcp")
        ? [createAgentToolsFeature(), createMcpServerFeature()]
        : []),
      createAuthFoundationFeature(),
      ...(features?.() ?? []),
    ];
    mountedFeatures = mounted.map(({ name }) => name);
    return {
      ...stackOptions,
      features: mounted,
      effectiveFeatures,
      extraContext: (deps) => {
        // Without the accessor ctx.config is undefined and every config-driven default is ignored.
        const configAccessorFactory = createConfigAccessorFactory(deps.registry, configResolver);
        return {
          configResolver,
          configEncryption,
          configAccessorFactory,
          ...context?.(deps, configAccessorFactory),
        };
      },
      authConfig: {
        membershipQuery: "tenant:query:memberships",
        tokenVerifier: (raw) => verifyToken(raw),
        ...auth,
      },
    };
  });

  /** The user behind a token, resolved the way run-prod-app wires it. */
  function verifyToken(raw: string, enabled: EffectiveFeaturesResolver = effectiveFeatures) {
    const { db, registry } = stack;
    return resolveTokenVerifier(
      { db, registry, redis: stack.redis.redis, effectiveFeatures: enabled },
      raw,
    );
  }

  const request = (method: string, path: string, token: string, body?: unknown) =>
    stack.http.raw(method, path, body, { Authorization: `Bearer ${token}` });
  const queryWith = (token: string, type: string, payload: object = {}) =>
    request("POST", "/api/query", token, { type, payload });

  return {
    stack,
    verifyToken,
    request,
    queryWith,
    writeWith: (token: string, type: string, payload: object = {}) =>
      request("POST", "/api/write", token, { type, payload }),
    /** What a call inside the granted scope answers. */
    statusOf: async (token: string) => (await queryWith(token, PatQueries.availableScopes)).status,

    turnFeatureOff,
    turnTokensOff: (tenantId: TenantId) => turnFeatureOff(tenantId, PAT_FEATURE),

    /** For jobs and the tenant lifecycle; everything else needs only a tenant id. */
    newTenant: () => storedTenant(stack),
    member: (account?: AccountOptions) => storedAccount(stack, account),

    mint: (owner: SessionUser, token: object = {}) =>
      stack.http.writeOk<MintedToken>(
        PatHandlers.create,
        { name: "test", scopes: ["tokens:read"], ...token },
        signedIn(owner),
      ),

    /** A row written directly: past the create rate limit, or of a kind the app does not mint. */
    async storeToken(
      { id: userId, tenantId }: SessionUser,
      { kind, ...row }: { readonly kind: PatKind; readonly expiresAt?: Temporal.Instant },
    ): Promise<MintedToken> {
      const { raw, hash, prefix } = mintPatToken(kind);
      const id = generateId();
      const now = getTemporal().Now.instant();
      await insertOne(stack.db, apiTokenTable, {
        id,
        userId,
        tenantId,
        name: "stored",
        tokenHash: hash,
        prefix,
        scopes: JSON.stringify(["tokens:read"]),
        createdAt: now,
        kind,
        expiresAt: now.add({ hours: 24 }),
        revokedAt: null,
        lastUsedAt: null,
        ...row,
      });
      return { id, token: raw, prefix };
    },

    async expireToken(id: string): Promise<void> {
      const expiresAt = getTemporal().Now.instant().subtract({ hours: 1 });
      await updateMany(stack.db, apiTokenTable, { expiresAt }, { id });
    },

    async tokenRow(id: string): Promise<TokenRow> {
      const row = await fetchOne<TokenRow>(stack.db, apiTokenTable, { id });
      if (!row) throw new Error(`no token row ${id}`);
      return row;
    },

    tokensOf: async (owner: SessionUser) =>
      (await stack.http.queryOk<{ rows: readonly OwnToken[] }>(PatQueries.mine, {}, owner)).rows,
  };
}
