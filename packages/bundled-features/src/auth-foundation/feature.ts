// kumiko-feature-version: 1
//
// auth-foundation — declares auth-middleware extension points:
//   - tokenVerifier (multi, shape-routed)
//   - sessionStore (single, required when foundation mounts)
//   - tenantResolver (single, optional)
//   - tenantExistence (single, optional)
//   - credentialRevoker (multi, optional)
//
// Provider-features register via `r.applyExtension({ name: EXT_*, entity: "<name>", ...plugin })`.
// Middleware / runProdApp resolve providers from the registry at boot
// (tokenVerifier/sessionStore) or request-time (tokenVerifier shape match).

import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { defineFeature, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import { systemScopedRunner } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  validateSessionStoreMultiplicity,
  validateTenantExistenceMultiplicity,
  validateTenantResolverMultiplicity,
  validateTokenVerifierMultiplicity,
} from "./boot-checks.ts";
import {
  type AuthProviderBaseDeps,
  type AuthProviderBuildDeps,
  EXT_CREDENTIAL_REVOKER,
  EXT_SESSION_STORE,
  EXT_TENANT_EXISTENCE,
  EXT_TENANT_RESOLVER,
  EXT_TOKEN_VERIFIER,
  isAuthProviderPlugin,
  isSessionStoreProvider,
  isTenantExistenceProvider,
  isTenantResolverProvider,
  type SessionStore,
  type TenantExistsFn,
  type TenantResolverFn,
  type TenantResolverTrust,
  tokenShapeMatches,
} from "./types.ts";

export {
  EXT_CREDENTIAL_REVOKER,
  EXT_SESSION_STORE,
  EXT_TENANT_EXISTENCE,
  EXT_TENANT_RESOLVER,
  EXT_TOKEN_VERIFIER,
} from "./types.ts";

const FEATURE_NAME = "auth-foundation";

export function createAuthFoundationFeature() {
  return defineFeature(
    FEATURE_NAME,
    (r) => {
      r.describe(
        "Declares auth-middleware extension points: `tokenVerifier` (Bearer), `sessionStore` (revocable JWT sid), optional `tenantResolver` + `tenantExistence` for anonymous multi-tenant. Provider-features register via r.applyExtension; mount auth-foundation with the matching provider features. The multi-provider `credentialRevoker` revokes every credential of a user (sessions, access tokens) on a password change or MFA state change.",
      );
      r.uiHints({
        displayLabel: "Auth Provider Foundation",
        category: "identity",
        recommended: false,
      });

      // Registry stores the usage, resolveTokenVerifier looks it up at request-time.
      r.extendsRegistrar(EXT_TOKEN_VERIFIER, {});
      r.bootCheck(({ features }) => validateTokenVerifierMultiplicity(features));

      // resolveSessionStore looks the usage up at boot/request-time.
      r.extendsRegistrar(EXT_SESSION_STORE, {});
      r.bootCheck(({ features }) => validateSessionStoreMultiplicity(features));

      // Optional — zero providers is fine (single-tenant / header-cookie).
      r.extendsRegistrar(EXT_TENANT_RESOLVER, {});
      r.bootCheck(({ features }) => validateTenantResolverMultiplicity(features));

      // Optional — zero providers skips the existence check.
      r.extendsRegistrar(EXT_TENANT_EXISTENCE, {});
      r.bootCheck(({ features }) => validateTenantExistenceMultiplicity(features));

      // Zero or more providers; revokeAllUserCredentials runs all of them.
      r.extendsRegistrar(EXT_CREDENTIAL_REVOKER, {});
    },
    { dedupeOptions: {} },
  );
}

// Providers run before any tenant or session exists (token verify, host to tenant), so their reads are cross-tenant by nature.
function systemScopedDeps<T extends AuthProviderBaseDeps>(deps: T): T {
  return {
    ...deps,
    db: systemScopedRunner(deps.db, "auth lookups run before a tenant is established"),
  };
}

/**
 * Tries every registered tokenVerifier provider's shape against `rawToken`
 * in registration order and calls the first match's verifier. Returns null
 * when no provider's shape matches, or when the matching provider's
 * verifier rejects the token.
 */
export async function resolveTokenVerifier(
  deps: AuthProviderBuildDeps & { readonly registry: Registry },
  rawToken: string,
): Promise<SessionUser | null> {
  const usages = deps.registry.getExtensionUsages(EXT_TOKEN_VERIFIER);
  for (const usage of usages) {
    if (!isAuthProviderPlugin(usage.options)) continue;
    if (!tokenShapeMatches(usage.options.shape, rawToken)) continue;
    const verify = await usage.options.build(systemScopedDeps(deps));
    return verify(rawToken);
  }
  return null;
}

/**
 * Resolves the single registered sessionStore provider. Assumes
 * validateSessionStoreMultiplicity already ran at boot — a missing provider
 * here means the app booted without going through the framework's boot
 * validator, not a runtime state resolveSessionStore should model.
 */
export async function resolveSessionStore(
  deps: AuthProviderBaseDeps & { readonly registry: Registry },
): Promise<SessionStore> {
  const usage = deps.registry.getExtensionUsages(EXT_SESSION_STORE)[0];
  if (!usage || !isSessionStoreProvider(usage.options)) {
    throw new Error(
      "[auth-foundation] no sessionStore provider registered — did the boot validator run?",
    );
  }
  return usage.options.build(systemScopedDeps(deps));
}

export type ResolvedTenantResolver = {
  readonly resolve: TenantResolverFn;
  readonly trust: TenantResolverTrust;
};

/** Optional tenantResolver — null when no provider registered. */
export async function resolveTenantResolver(
  deps: AuthProviderBaseDeps & { readonly registry: Registry },
): Promise<ResolvedTenantResolver | null> {
  const usage = deps.registry.getExtensionUsages(EXT_TENANT_RESOLVER)[0];
  if (!usage) return null;
  if (!isTenantResolverProvider(usage.options)) {
    throw new Error(
      "[auth-foundation] tenantResolver provider registered without a valid TenantResolverProvider",
    );
  }
  const resolve = await usage.options.build(systemScopedDeps(deps));
  return { resolve, trust: usage.options.trust };
}

/** Optional tenantExistence — null when no provider registered. */
export async function resolveTenantExistence(
  deps: AuthProviderBaseDeps & { readonly registry: Registry },
): Promise<TenantExistsFn | null> {
  const usage = deps.registry.getExtensionUsages(EXT_TENANT_EXISTENCE)[0];
  if (!usage) return null;
  if (!isTenantExistenceProvider(usage.options)) {
    throw new Error(
      "[auth-foundation] tenantExistence provider registered without a valid TenantExistenceProvider",
    );
  }
  return usage.options.build(systemScopedDeps(deps));
}
