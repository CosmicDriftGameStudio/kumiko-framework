import { AUDIT_FEATURE, createTokenAudit } from "@cosmicdrift/kumiko-bundled-features/audit";
import {
  EXT_SESSION_STORE,
  EXT_TOKEN_VERIFIER,
  resolveTokenVerifier,
} from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  AUTH_MFA_FEATURE,
  bindMfaTokenSecretsFromFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { BOOTSTRAP_ADMIN_EMAIL_ENV } from "@cosmicdrift/kumiko-bundled-features/foundation-shared";
import {
  PAT_FEATURE,
  patRateLimitFromFeature,
} from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { UserQueries } from "@cosmicdrift/kumiko-bundled-features/user";
import {
  type AuthRoutesConfig,
  createRedisLoginRateLimiter,
  type LoginRateLimiter,
  type TokenVerifier,
} from "@cosmicdrift/kumiko-framework/api";
import type {
  EffectiveFeaturesResolver,
  FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import type { ObservabilityProvider } from "@cosmicdrift/kumiko-framework/observability";
import { assertMfaSwitchTenantGate, buildSharedAuthRoutes } from "./boot/shared-boot-steps.ts";
import {
  buildPreviewLoginConfig,
  type PreviewLoginOption,
} from "./boot-options/preview-login-option.ts";
import { buildProdSessionAuth } from "./run-prod-app-boot-context.ts";
import type { ProdBootConfig, ProdComposedFeatures } from "./run-prod-app-config.ts";
import type { ProdConnections } from "./run-prod-app-connections.ts";
import { shouldWireProdSessions } from "./session-wiring.ts";

type PatAuthFragment = {
  readonly tokenVerifier: TokenVerifier;
  readonly patRateLimiter: LoginRateLimiter;
  // Set when the audit feature is mounted: refusals of the /api/* PAT middleware land in the token log.
  readonly onPatRejected?: AuthRoutesConfig["onPatRejected"];
};

export type ProdAuthWiring = {
  readonly mfaFeature: FeatureDefinition | undefined;
  readonly sessionAuthFragment: Awaited<ReturnType<typeof buildProdSessionAuth>> | undefined;
  readonly patAuthFragment: PatAuthFragment | undefined;
};

// Sessions are wired directly because db has already been created; unlike
// runDevApp, no late binding is needed. Once a sessionChecker is wired, JWTs
// without sid are rejected, so production sessions cannot be bypassed.
// Credential revocation needs no boot wiring: sessions and PAT register as
// auth-foundation credentialRevokers. The sessionStore provider goes through
// resolveSessionStore.
export async function wireProdAuth(
  config: ProdBootConfig,
  composed: ProdComposedFeatures,
  connections: ProdConnections,
  effectiveFeaturesResolver: EffectiveFeaturesResolver | undefined,
  meter: ObservabilityProvider["meter"],
): Promise<ProdAuthWiring> {
  const { features, registry, effectiveAuth } = composed;
  const { db, redis } = connections;
  const mfaFeature = features.find((f) => f.name === AUTH_MFA_FEATURE);
  if (mfaFeature) {
    bindMfaTokenSecretsFromFeature(mfaFeature)?.(config.jwtSecret, config.envSource);
    assertMfaSwitchTenantGate(registry, "runProdApp");
  }
  const patFeature = features.find((f) => f.name === PAT_FEATURE);
  const sessionAuthFragment = shouldWireProdSessions(
    Boolean(effectiveAuth),
    registry.getExtensionUsages(EXT_SESSION_STORE).length > 0,
  )
    ? await buildProdSessionAuth(db, registry)
    : undefined;

  // Token-verifier opt-in: any provider feature (personal-access-tokens, a
  // future auth-provider-jwt, ...) self-registers via
  // r.applyExtension({ name: EXT_TOKEN_VERIFIER, ... }) — wire one generic resolver
  // whenever at least one is mounted, resolved by shape at request-time.
  // PAT keeps its own per-token rate limiter (patRateLimiter), unrelated to
  // verification.
  const hasTokenVerifierProviders = registry.getExtensionUsages(EXT_TOKEN_VERIFIER).length > 0;
  let patAuthFragment: PatAuthFragment | undefined;
  // Without a tier engine or feature toggles every mounted feature is on for every tenant.
  const mountedFeatures: ReadonlySet<string> = new Set(features.map((f) => f.name));
  const effectiveFeatures = effectiveFeaturesResolver ?? (() => mountedFeatures);
  if (effectiveAuth && patFeature && hasTokenVerifierProviders) {
    const rl = patRateLimitFromFeature(patFeature);
    const tokenAudit = registry.getFeature(AUDIT_FEATURE)
      ? createTokenAudit({ db, redis, meter })
      : undefined;
    patAuthFragment = {
      tokenVerifier: (rawToken) =>
        resolveTokenVerifier(
          {
            db,
            redis,
            effectiveFeatures,
            registry,
            ...(tokenAudit && { onTokenRefused: tokenAudit.logTokenRefusal }),
          },
          rawToken,
        ),
      patRateLimiter: createRedisLoginRateLimiter(redis, rl.maxRequests, rl.windowMs, "pat"),
      ...(tokenAudit && { onPatRejected: tokenAudit.logPatRejection }),
    };
  }
  return { mfaFeature, sessionAuthFragment, patAuthFragment };
}

function buildMfaRateLimits(
  redis: ProdConnections["redis"],
): Pick<
  AuthRoutesConfig,
  "mfaVerifyRateLimit" | "mfaPreauthEnableStartRateLimit" | "mfaPreauthConfirmRateLimit"
> {
  return {
    mfaVerifyRateLimit: createRedisLoginRateLimiter(redis, undefined, undefined, "mfa-verify"),
    mfaPreauthEnableStartRateLimit: createRedisLoginRateLimiter(
      redis,
      undefined,
      undefined,
      "mfa-preauth-start",
    ),
    mfaPreauthConfirmRateLimit: createRedisLoginRateLimiter(
      redis,
      undefined,
      undefined,
      "mfa-preauth-confirm",
    ),
  };
}

export function buildProdAuthRoutes(
  effectiveAuth: NonNullable<ProdComposedFeatures["effectiveAuth"]>,
  config: ProdBootConfig,
  composed: ProdComposedFeatures,
  connections: ProdConnections,
  authWiring: ProdAuthWiring,
  previewLoginOption: PreviewLoginOption | undefined,
): AuthRoutesConfig {
  const { redis } = connections;
  const previewLogin = buildPreviewLoginConfig(
    previewLoginOption,
    config.envSource[BOOTSTRAP_ADMIN_EMAIL_ENV],
  );
  const { authPublicOrigin } = composed;
  const { trustedProxyHops } = config;
  return {
    ...buildSharedAuthRoutes(effectiveAuth, Boolean(authWiring.mfaFeature), composed.features),
    userQuery: UserQueries.findForAuth,
    // Redis-backed, not the in-memory default createAuthRoutes falls
    // back to — an in-process limiter only rate-limits within a single
    // replica, so a multi-instance prod deployment would silently give
    // each replica its own bucket. Redis is required infra
    // here already (REDIS_URL), so this is free.
    loginRateLimit: createRedisLoginRateLimiter(redis),
    secureCookies: effectiveAuth.secureCookies ?? true,
    ...(authPublicOrigin !== undefined && { publicOrigin: authPublicOrigin }),
    ...(previewLogin && { previewLogin }),
    ...(trustedProxyHops !== undefined && { trustedProxyHops }),
    ...authWiring.sessionAuthFragment,
    ...authWiring.patAuthFragment,
    ...(authWiring.mfaFeature && buildMfaRateLimits(redis)),
  };
}
