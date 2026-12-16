// kumiko-feature-version: 1
//
// Type contracts for auth-foundation's `tokenVerifier` extension point.
// Provider-features (future: auth-provider-jwt, auth-provider-pat) register
// an AuthProviderPlugin via `r.applyExtension({ name: EXT_TOKEN_VERIFIER, entity: "<name>", ...plugin })`.
//
// **Shape-match routing:** unlike file-foundation/mail-foundation (one active
// provider per tenant, chosen via a config-key), token verification happens
// BEFORE the tenant is known — there's nothing to select on. Every registered
// provider declares a static `shape` (how to recognize its own tokens by
// looking at the raw bearer value); `resolveTokenVerifier` tries each
// provider's shape in turn and calls the first match's verifier.

import type {
  DeviceSecretIssuer,
  SessionChecker,
  SessionCreator,
  SessionRenewer,
  SessionRevoker,
} from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection, DbRunner } from "@cosmicdrift/kumiko-framework/db";
import type {
  EffectiveFeaturesResolver,
  Registry,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Redis } from "ioredis";

export const EXT_TOKEN_VERIFIER = "tokenVerifier" as const;

/**
 * Deps available to a provider's `build()`. DB access only — a hot-path
 * resolver (see personal-access-tokens/resolver.ts) needs a raw-DB handle
 * for a point-read + live-role-resolution, not a per-request ctx (there is
 * no tenant/session yet at verify-time).
 */
export type AuthProviderBaseDeps = { readonly db: DbConnection };

/** Deps of a token verifier: everything is passed in explicitly, a provider keeps no module state. */
export type AuthProviderBuildDeps = AuthProviderBaseDeps & {
  readonly redis: Redis;
  // Which features are on for a tenant; a provider that belongs to a toggleable feature refuses tokens of tenants that switched it off.
  readonly effectiveFeatures: EffectiveFeaturesResolver;
  // A provider reports a token that matched a stored row but is no longer valid (revoked, expired), so the tenant's token log
  // can show later calls of a switched-off token. Only called for a matching secret: it gives an attacker no oracle.
  readonly onTokenRefused?: (info: TokenRefusal) => void | Promise<void>;
};

export type TokenRefusal = {
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly tokenId: string;
  readonly reason: "revoked" | "expired" | "kind_not_allowed";
};

/** How to recognize this provider's tokens by looking at the raw bearer value. */
export type TokenShape =
  | { readonly kind: "jwt" }
  | { readonly kind: "prefix"; readonly prefix: string };

export type AuthVerifier = (rawToken: string) => Promise<SessionUser | null>;

export type AuthProviderPlugin = {
  readonly shape: TokenShape;
  readonly build: (deps: AuthProviderBuildDeps) => Promise<AuthVerifier> | AuthVerifier;
};

export function isValidTokenShape(shape: unknown): shape is TokenShape {
  if (typeof shape !== "object" || shape === null || !("kind" in shape)) return false;
  const kind = shape.kind;
  if (kind === "jwt") return true;
  if (kind === "prefix") {
    const prefix = "prefix" in shape ? shape.prefix : undefined;
    return typeof prefix === "string" && prefix.length > 0;
  }
  return false;
}

// extension-usage `options` is engine-payload (unknown) — structurally validate
// instead of casting blind. Mirrors file-foundation's isFileProviderPlugin.
export function isAuthProviderPlugin(o: unknown): o is AuthProviderPlugin {
  return (
    typeof o === "object" &&
    o !== null &&
    "build" in o &&
    typeof o.build === "function" &&
    "shape" in o &&
    isValidTokenShape(o.shape)
  );
}

export function tokenShapeMatches(shape: TokenShape, rawToken: string): boolean {
  if (shape.kind === "prefix") return rawToken.startsWith(shape.prefix);
  return rawToken.split(".").length === 3;
}

/** Static discriminator used by the multiplicity boot-check to detect two providers claiming the same shape. */
export function tokenShapeKey(shape: TokenShape): string {
  return shape.kind === "jwt" ? "jwt" : `prefix:${shape.prefix}`;
}

// Session-store extension point. Unlike EXT_TOKEN_VERIFIER, this is
// single-provider — sessions have no per-provider shape to route on, so
// exactly one implementation must be registered (boot-fails on 0 or ≥2).

export const EXT_SESSION_STORE = "sessionStore" as const;

export type SessionStore = {
  readonly creator: SessionCreator;
  readonly revoker: SessionRevoker;
  readonly checker: SessionChecker;
  // Optional: a store without them leaves device-secret renewal unmounted.
  readonly deviceSecretIssuer?: DeviceSecretIssuer;
  readonly sessionRenewer?: SessionRenewer;
};

export type SessionStoreProvider = {
  readonly build: (deps: AuthProviderBaseDeps) => Promise<SessionStore> | SessionStore;
};

export function isSessionStoreProvider(o: unknown): o is SessionStoreProvider {
  return typeof o === "object" && o !== null && "build" in o && typeof o.build === "function";
}

// Credential-revoker extension point. Multi-provider: every registered
// provider (sessions, personal-access-tokens, ...) is called when a password
// or MFA state change must invalidate a user's credentials.

export const EXT_CREDENTIAL_REVOKER = "credentialRevoker" as const;

// Revokes every live credential of one kind for a user, across all tenants, on the given runner (the caller's transaction).
export type CredentialRevoker = {
  readonly revokeAllForUser: (
    runner: DbRunner,
    userId: string,
    options: { readonly keepSessionId?: string | undefined; readonly registry: Registry },
  ) => Promise<number>;
};

export function isCredentialRevoker(o: unknown): o is CredentialRevoker {
  return (
    typeof o === "object" &&
    o !== null &&
    "revokeAllForUser" in o &&
    typeof o.revokeAllForUser === "function"
  );
}

// Tenant-resolution extension points. Both are single-provider and
// optional — zero registered means today's single-tenant / header-cookie
// path (no subdomain resolver, no existence check). ≥2 fails boot.

export const EXT_TENANT_RESOLVER = "tenantResolver" as const;
export const EXT_TENANT_EXISTENCE = "tenantExistence" as const;

/** Trust mode for a registered tenantResolver — mirrors AnonymousAccessConfig.resolverTrust. */
export type TenantResolverTrust = "authoritative" | "fallback-only";

/**
 * Resolves the tenant for an unauthenticated request. Return null when no
 * tenant can be determined — middleware rejects with 400. Throw only on
 * infrastructure failures.
 */
export type TenantResolverFn = (
  // Hono Context — typed loosely so auth-foundation stays free of a hono dep.
  // Callers cast at the boundary (same shape as framework TenantResolver).
  c: unknown,
) => Promise<string | null> | string | null;

export type TenantExistsFn = (tenantId: string) => Promise<boolean> | boolean;

export type TenantResolverProvider = {
  readonly trust: TenantResolverTrust;
  readonly build: (deps: AuthProviderBaseDeps) => Promise<TenantResolverFn> | TenantResolverFn;
};

export type TenantExistenceProvider = {
  readonly build: (deps: AuthProviderBaseDeps) => Promise<TenantExistsFn> | TenantExistsFn;
};

export function isTenantResolverTrust(v: unknown): v is TenantResolverTrust {
  return v === "authoritative" || v === "fallback-only";
}

export function isTenantResolverProvider(o: unknown): o is TenantResolverProvider {
  return (
    typeof o === "object" &&
    o !== null &&
    "build" in o &&
    typeof o.build === "function" &&
    "trust" in o &&
    isTenantResolverTrust(o.trust)
  );
}

export function isTenantExistenceProvider(o: unknown): o is TenantExistenceProvider {
  return typeof o === "object" && o !== null && "build" in o && typeof o.build === "function";
}

// r.applyExtension options-shape for auth-foundation's extension points.
declare module "@cosmicdrift/kumiko-framework/engine" {
  interface KumikoExtensionOptionsMap {
    [EXT_TOKEN_VERIFIER]: AuthProviderPlugin;
    [EXT_SESSION_STORE]: SessionStoreProvider;
    [EXT_TENANT_RESOLVER]: TenantResolverProvider;
    [EXT_TENANT_EXISTENCE]: TenantExistenceProvider;
    [EXT_CREDENTIAL_REVOKER]: CredentialRevoker;
  }
}
