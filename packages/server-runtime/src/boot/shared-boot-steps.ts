// Boot steps that runProdApp, the dev server and the worker processes run
// identically. Each step keeps the caller in charge of ordering, logging sinks
// and cleanup policy: those differ between the processes.

import {
  AuthErrors,
  AuthHandlers,
  AuthQueries,
  LOGIN_LINK_SESSION_EXCHANGE_METHOD,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  type SeedAdminOptions,
  seedAdminGuarded,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import { AuthMfaHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { AuthPasskeyHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-passkey";
import { TenantQueries } from "@cosmicdrift/kumiko-bundled-features/tenant";
import type { AuthRoutesConfig } from "@cosmicdrift/kumiko-framework/api";
import type { KmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  bindAppProjectionRegistry,
  createDbConnection,
  type DbConnection,
  dbConnectionOptionsFromEnv,
  outsideTransactionPoolOptionsFromEnv,
  type RowLevelSecurityMode,
  serverTimeoutOptionsFromEnv,
  withSessionAdvisoryLock,
} from "@cosmicdrift/kumiko-framework/db";
import {
  collectWriteHandlerQns,
  type EffectiveFeaturesResolver,
  type FeatureDefinition,
  findTierResolverUsage,
  type ListDefaultsOptions,
  type Registry,
  type RowAction,
  requireTierResolverPlugin,
  type ValidateBootOptions,
  validateAppCustomScreenWriteQns,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import type { CacheSyncBus } from "@cosmicdrift/kumiko-framework/redis";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { warnIfNonUtcServerTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { FeatureTogglesWiring } from "../boot-options/feature-toggles-option.ts";
import type { DbSeedFn, SeedFollowUp } from "../boot-options/seed-shortcuts.ts";
import {
  type AuthOptionsCarrier,
  buildComposeAuthOptions,
  composeFeatures,
} from "../compose-features.ts";
import type { RunProdAppAuthOptions } from "../run-prod-app.ts";
import { applyBootSeeds } from "./apply-boot-seeds.ts";
import { type DatabaseWaitClock, waitUntilDatabaseReachable } from "./wait-for-database.ts";

/** Returns `envSource` itself (it may be `process.env`) when there is nothing to layer under it. */
export function withEnvDefaults(
  envDefaults: Readonly<Record<string, string | undefined>>,
  envSource: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.keys(envDefaults).length > 0 ? { ...envDefaults, ...envSource } : envSource;
}

export function composeAppFeatures(
  appFeatures: readonly FeatureDefinition[],
  bootFeatures: readonly FeatureDefinition[],
  effectiveAuth: AuthOptionsCarrier | undefined,
  listDefaults?: ListDefaultsOptions,
  memberRowActions?: readonly RowAction[],
): readonly FeatureDefinition[] {
  const composeAuthOptions = buildComposeAuthOptions(effectiveAuth);
  return composeFeatures([...appFeatures, ...bootFeatures], {
    includeBundled: !!effectiveAuth,
    ...(composeAuthOptions && { authOptions: composeAuthOptions }),
    ...(listDefaults && { listDefaults }),
    ...(memberRowActions && { memberRowActions }),
  });
}

export function validateBootAndWarnTz(
  features: readonly FeatureDefinition[],
  bootOptions: ValidateBootOptions,
): void {
  validateBoot(features, bootOptions);
  warnIfNonUtcServerTimeZone();
}

export function validateComposedFeatures(
  features: readonly FeatureDefinition[],
  bootOptions: ValidateBootOptions,
): void {
  validateBootAndWarnTz(features, bootOptions);
  validateAppCustomScreenWriteQns(process.cwd(), collectWriteHandlerQns(features));
}

export function assertMfaSwitchTenantGate(registry: Registry, processName: string): void {
  if (registry.getWriteHandler(AuthHandlers.switchTenantMfaGate) === undefined) {
    throw new Error(
      `[${processName}] auth-mfa is mounted but ${AuthHandlers.switchTenantMfaGate} is not registered: ` +
        "createAuthEmailPasswordFeature registers it only when mfaStatusChecker is set, and without it " +
        "POST /auth/switch-tenant would mint sessions without the second factor",
    );
  }
}

export async function buildEffectiveFeaturesResolver(deps: {
  readonly features: readonly FeatureDefinition[];
  readonly featureToggles: FeatureTogglesWiring | undefined;
  readonly db: DbConnection;
  readonly registry: Registry;
  readonly cacheSync: CacheSyncBus;
}): Promise<EffectiveFeaturesResolver | undefined> {
  const { features, featureToggles, db, registry, cacheSync } = deps;
  const tierResolverUsage = findTierResolverUsage(features);
  const tierResolver = tierResolverUsage
    ? await requireTierResolverPlugin(tierResolverUsage).build({ db, registry, cacheSync })
    : undefined;
  if (!featureToggles) return tierResolver;
  const bound = await featureToggles.bind({ db, registry, cacheSync, tierResolver });
  return bound.resolver;
}

export async function runSeedFollowUps(
  followUps: readonly SeedFollowUp[],
  deps: Parameters<SeedFollowUp>[0],
): Promise<void> {
  for (const followUp of followUps) {
    await followUp(deps);
  }
}

export const BOOT_SEEDS_LOCK_KEY = 0x62_73_65_64; // 'bsed'

export async function applyStandardBootSeeds(deps: {
  readonly db: DbConnection;
  readonly registry: Registry;
  readonly admin: SeedAdminOptions | undefined;
  readonly shortcutSeeds: readonly DbSeedFn[];
  readonly cipher: EnvelopeCipher | undefined;
  readonly processName: string;
  readonly databaseWait?: DatabaseWaitClock;
}): Promise<{ readonly adminUserId?: string; readonly followUps: readonly SeedFollowUp[] }> {
  const { db, registry, admin, shortcutSeeds, cipher, processName, databaseWait } = deps;
  let adminUserId: string | undefined;
  let followUps: SeedFollowUp[] = [];
  // Seeds are idempotent, so a transient connection error re-runs the whole sequence; any other
  // error stays fatal. Later boot steps build on the seeds, so this cannot continue in the background.
  await waitUntilDatabaseReachable(
    // Serialised across instances: seedUser is check-then-insert, so two booting replicas could
    // otherwise both insert the same admin.
    () =>
      withSessionAdvisoryLock(db, BOOT_SEEDS_LOCK_KEY, async () => {
        followUps = [];
        if (admin) {
          // Operator-created account, not a self-registration: under emailVerificationMode "strict"
          // an unverified seed admin could never log in. `admin.emailVerified` still overrides.
          adminUserId = (await seedAdminGuarded(db, { emailVerified: true, ...admin })).id;
        }
        for (const seed of shortcutSeeds) {
          const followUp = await seed(db);
          if (typeof followUp === "function") followUps.push(followUp);
        }
        // The helper indirection is what config-seed-boot.integration.ts pins — keep it as a single call.
        await applyBootSeeds({
          registry,
          db,
          ...(cipher && { cipher }),
        });
      }),
    { ...databaseWait, processName, target: "database (boot seeds)" },
  );
  return adminUserId === undefined ? { followUps } : { adminUserId, followUps };
}

const MFA_ROUTE_HANDLERS = {
  mfaVerifyHandler: AuthMfaHandlers.verify,
  switchTenantMfaGateHandler: AuthHandlers.switchTenantMfaGate,
  mfaPreauthConfirmHandler: AuthMfaHandlers.enableConfirmPreauth,
};

type SharedAuthFlowFields = Pick<
  RunProdAppAuthOptions,
  "passwordReset" | "emailVerification" | "accountUnlock" | "signup" | "invite"
>;

type AuthFlowRoutes = Pick<
  AuthRoutesConfig,
  "passwordReset" | "emailVerification" | "accountUnlock" | "signup" | "invite"
>;

function buildAuthFlowRoutes(effectiveAuth: SharedAuthFlowFields): AuthFlowRoutes {
  return {
    ...(effectiveAuth.passwordReset && {
      passwordReset: {
        requestHandler: AuthHandlers.requestPasswordReset,
        confirmHandler: AuthHandlers.resetPassword,
      },
    }),
    ...(effectiveAuth.emailVerification && {
      emailVerification: {
        requestHandler: AuthHandlers.requestEmailVerification,
        confirmHandler: AuthHandlers.verifyEmail,
      },
    }),
    ...(effectiveAuth.accountUnlock && {
      accountUnlock: {
        requestHandler: AuthHandlers.requestAccountUnlock,
        confirmHandler: AuthHandlers.confirmAccountUnlock,
      },
    }),
    ...(effectiveAuth.signup && {
      signup: {
        requestHandler: AuthHandlers.signupRequest,
        confirmHandler: AuthHandlers.signupConfirm,
      },
    }),
    ...(effectiveAuth.invite && {
      invite: {
        acceptHandler: AuthHandlers.inviteAccept,
        acceptWithLoginHandler: AuthHandlers.inviteAcceptWithLogin,
        signupCompleteHandler: AuthHandlers.inviteSignupComplete,
        infoHandler: AuthQueries.inviteInfo,
      },
    }),
  };
}

export type SharedAuthRouteSource = SharedAuthFlowFields &
  Pick<
    RunProdAppAuthOptions,
    | "loginErrorStatusMap"
    | "sessionExchangeHandlers"
    | "sessionExchangeRateLimit"
    | "cookieDomain"
    | "retiredCookieDomains"
    | "allowedOrigins"
    | "unsafeSkipOriginCheck"
    | "postAuthLanding"
  >;

export type SharedAuthRoutes = AuthFlowRoutes &
  Pick<
    AuthRoutesConfig,
    | "membershipQuery"
    | "loginHandler"
    | "loginErrorStatusMap"
    | "sessionExchangeHandlers"
    | "sessionExchangeRateLimit"
    | "cookieDomain"
    | "retiredCookieDomains"
    | "allowedOrigins"
    | "unsafeSkipOriginCheck"
    | "postAuthLanding"
    | "mfaVerifyHandler"
    | "switchTenantMfaGateHandler"
    | "mfaPreauthEnableStartHandler"
    | "mfaPreauthConfirmHandler"
    | "loginCode"
    | "loginLink"
    | "passkey"
  >;

// Which sign-in routes exist follows from the mounted features, so the dev chooses loginMethods and
// the passkey feature in one place and the routes cannot disagree with the handlers.
function registersWriteHandler(features: readonly FeatureDefinition[], qualified: string): boolean {
  return features.some((feature) =>
    Object.keys(feature.writeHandlers ?? {}).some(
      (name) => `${feature.name}:write:${name}` === qualified,
    ),
  );
}

function registersQueryHandler(features: readonly FeatureDefinition[], qualified: string): boolean {
  return features.some((feature) =>
    Object.keys(feature.queryHandlers ?? {}).some(
      (name) => `${feature.name}:query:${name}` === qualified,
    ),
  );
}

function buildSignInRoutes(
  features: readonly FeatureDefinition[],
): Pick<SharedAuthRoutes, "loginHandler" | "loginCode" | "passkey"> {
  const has = (qualified: string) => registersWriteHandler(features, qualified);
  return {
    ...(has(AuthHandlers.login) && { loginHandler: AuthHandlers.login }),
    ...(has(AuthHandlers.requestLoginCode) &&
      has(AuthHandlers.loginWithCode) && {
        loginCode: {
          requestHandler: AuthHandlers.requestLoginCode,
          loginHandler: AuthHandlers.loginWithCode,
        },
      }),
    ...(has(AuthPasskeyHandlers.loginOptions) &&
      has(AuthPasskeyHandlers.loginVerify) && {
        passkey: {
          optionsHandler: AuthPasskeyHandlers.loginOptions,
          verifyHandler: AuthPasskeyHandlers.loginVerify,
        },
      }),
  };
}

function buildOptionalRouteSettings(
  effectiveAuth: SharedAuthRouteSource,
): Partial<SharedAuthRoutes> {
  return {
    ...(effectiveAuth.sessionExchangeRateLimit !== undefined && {
      sessionExchangeRateLimit: effectiveAuth.sessionExchangeRateLimit,
    }),
    ...(effectiveAuth.sessionExchangeHandlers !== undefined && {
      sessionExchangeHandlers: effectiveAuth.sessionExchangeHandlers,
    }),
    ...(effectiveAuth.cookieDomain !== undefined && {
      cookieDomain: effectiveAuth.cookieDomain,
    }),
    ...(effectiveAuth.retiredCookieDomains !== undefined && {
      retiredCookieDomains: effectiveAuth.retiredCookieDomains,
    }),
    ...(effectiveAuth.allowedOrigins !== undefined && {
      allowedOrigins: effectiveAuth.allowedOrigins,
    }),
    ...(effectiveAuth.unsafeSkipOriginCheck !== undefined && {
      unsafeSkipOriginCheck: effectiveAuth.unsafeSkipOriginCheck,
    }),
    ...(effectiveAuth.postAuthLanding !== undefined && {
      postAuthLanding: effectiveAuth.postAuthLanding,
    }),
  };
}

const DEFAULT_LOGIN_ERROR_STATUS_MAP = {
  [AuthErrors.invalidCredentials]: 401,
  [AuthErrors.noMembership]: 403,
};

// The loginLink option on the auth feature is all an app passes: the exchange method, the request
// route and the 422 for a dead link follow from the registered handlers.
function buildLoginLinkRoutes(
  effectiveAuth: SharedAuthRouteSource,
  features: readonly FeatureDefinition[],
): Partial<SharedAuthRoutes> {
  if (
    !registersWriteHandler(features, AuthHandlers.loginWithLink) ||
    !registersWriteHandler(features, AuthHandlers.requestLoginLink)
  ) {
    return {};
  }
  return {
    loginLink: {
      requestHandler: AuthHandlers.requestLoginLink,
      ...(registersQueryHandler(features, AuthQueries.loginLinkInfo) && {
        infoHandler: AuthQueries.loginLinkInfo,
      }),
    },
    sessionExchangeHandlers: {
      ...effectiveAuth.sessionExchangeHandlers,
      [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: AuthHandlers.loginWithLink,
    },
    loginErrorStatusMap: {
      ...(effectiveAuth.loginErrorStatusMap ?? DEFAULT_LOGIN_ERROR_STATUS_MAP),
      [AuthErrors.invalidLoginLink]: 422,
    },
  };
}

function buildMfaRoutes(
  hasMfa: boolean,
  features: readonly FeatureDefinition[],
): Partial<SharedAuthRoutes> {
  if (!hasMfa) return {};
  return {
    ...MFA_ROUTE_HANDLERS,
    ...(registersWriteHandler(features, AuthMfaHandlers.enableStartPreauth) && {
      mfaPreauthEnableStartHandler: AuthMfaHandlers.enableStartPreauth,
    }),
  };
}

export function buildSharedAuthRoutes(
  effectiveAuth: SharedAuthRouteSource,
  hasMfa: boolean,
  features: readonly FeatureDefinition[],
): SharedAuthRoutes {
  // The exchange route mints sessions without a second factor, so with auth-mfa mounted it would be
  // a way around MFA; only the login link runs the MFA gate itself.
  const exchangeMethodsWithoutMfaGate = Object.keys(
    effectiveAuth.sessionExchangeHandlers ?? {},
  ).filter((method) => method !== LOGIN_LINK_SESSION_EXCHANGE_METHOD);
  if (hasMfa && exchangeMethodsWithoutMfaGate.length > 0) {
    throw new Error(
      "[kumiko:boot] session-exchange handlers cannot enforce MFA yet; " +
        "unmount auth-mfa or remove sessionExchangeHandlers.",
    );
  }
  return {
    membershipQuery: TenantQueries.memberships,
    ...buildSignInRoutes(features),
    loginErrorStatusMap: effectiveAuth.loginErrorStatusMap ?? DEFAULT_LOGIN_ERROR_STATUS_MAP,
    ...buildOptionalRouteSettings(effectiveAuth),
    ...buildLoginLinkRoutes(effectiveAuth, features),
    ...buildMfaRoutes(hasMfa, features),
    ...buildAuthFlowRoutes(effectiveAuth),
  };
}

export async function waitForKmsHealthy(
  kms: KmsAdapter,
  processName: string,
  deadline: number,
  clock?: DatabaseWaitClock,
): Promise<void> {
  const kmsHealth = await waitUntilDatabaseReachable(() => kms.health(), {
    ...clock,
    processName,
    target: "KMS",
    deadline,
  });
  if (!kmsHealth.ok) {
    throw new Error(
      `[${processName}] BOOT ABORTED — KMS health check failed (latency ${kmsHealth.latencyMs}ms)`,
    );
  }
}

export function openDatabasePools(
  databaseUrl: string,
  envSource: Record<string, string | undefined>,
  rowLevelSecurity: RowLevelSecurityMode,
  registry: Registry,
): {
  readonly db: DbConnection;
  readonly closeDb: () => Promise<void>;
  readonly outsideTransactionDb: DbConnection;
  readonly closeOutsideTransactionDb: () => Promise<void>;
} {
  const { db, close: closeDb } = createDbConnection({
    url: databaseUrl,
    rowLevelSecurity,
    ...dbConnectionOptionsFromEnv(envSource),
    ...serverTimeoutOptionsFromEnv(envSource),
  });
  const { db: outsideTransactionDb, close: closeOutsideTransactionDb } = createDbConnection({
    url: databaseUrl,
    rowLevelSecurity,
    ...outsideTransactionPoolOptionsFromEnv(envSource),
    ...serverTimeoutOptionsFromEnv(envSource),
  });
  return {
    db: bindAppProjectionRegistry(db, registry),
    closeDb,
    outsideTransactionDb: bindAppProjectionRegistry(outsideTransactionDb, registry),
    closeOutsideTransactionDb,
  };
}
