/// <reference types="bun-types" preserve="true" />
// runProdApp — production-grade bootstrap wrapper for Kumiko apps.
//
// Symmetric with runDevApp, but:
//   - DATABASE_URL / REDIS_URL / JWT_SECRET come from env (fail-fast at boot;
//     no ephemeral test databases)
//   - Hard schema-drift gate: checks kumiko/migrations against
//     _kumiko_migrations and verifies every expected table with tableExists.
//     Boot never runs CREATE TABLE automatically; migrations are applied by
//     CI (`bun /app/kumiko.js schema apply`) and boot only validates them. This avoids
//     races in multi-replica deployments and keeps schema state reviewable.
//   - Idempotent seeds run only when the database is empty, using an
//     `isDbEmpty` probe per seed. Reboots after the first seed are no-ops.
//   - HTTP server via Bun.serve with graceful SIGTERM/SIGINT → drain().
//   - Auth routes and bundled features are mixed automatically when `auth:` is
//     set, using the same logic as runDevApp.
//
// App authors write:
//   await runProdApp({ features, envSchema, auth, anonymousAccess, seeds });
//
// Container/Coolify sets:
//   DATABASE_URL=postgresql://...
//   REDIS_URL=redis://...
//   JWT_SECRET=<random-32+>  (always required — also signs password-reset and
//     email-verification HMAC tokens, a separate non-rotating token family)
//     — additionally, for zero-downtime rotation of the session-JWT signing
//     key specifically:
//   JWT_SECRET_V1=<random-32+>  (repeat _V2, _V3, ... per rotation)
//   JWT_SECRET_CURRENT_VERSION=1  (which V<n> signs new tokens; the others
//     still verify in-flight tokens until they expire)
//   Setting JWT_SECRET_V1 + JWT_SECRET_CURRENT_VERSION switches to the keyring: every token carries a kid,
//   tokens without one are rejected, so users log in once after the switch. JWT_SECRET stays required for
//   the HMAC token family.
//   PORT=3000
//   KUMIKO_INSTANCE_ID=<stable per replica>

import type {
  AccountLockoutOptions,
  AccountUnlockOptions,
  AuthEmailPasswordOptions,
  AuthMailLocale,
  AuthPaths,
  EmailVerificationOptions,
  InviteOptions,
  LoginCodeOptions,
  LoginLinkOptions,
  LoginMethod,
  PasswordResetOptions,
  SignupOptions,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import type { SeedAdminOptions } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import type {
  ExtraRouteDefinition,
  KumikoServeEnv,
  LoginRateLimiter,
  PostAuthLandingResolver,
  SseBroker,
} from "@cosmicdrift/kumiko-framework/api";
import type { KmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  assertRowLevelSecurityBootState,
  knownTablesOf,
  type RowLevelSecurityMode,
} from "@cosmicdrift/kumiko-framework/db";
import type {
  FeatureDefinition,
  ListDefaultsOptions,
  RowAction,
  ValidateBootOptions,
} from "@cosmicdrift/kumiko-framework/engine";
import type { AllInOneEntrypoint, ApiEntrypoint } from "@cosmicdrift/kumiko-framework/entrypoint";
import type { ComposedEnvSchema, KumikoBootError } from "@cosmicdrift/kumiko-framework/env";
import type { ErrorDocsConfig } from "@cosmicdrift/kumiko-framework/errors";
import { assertSeedModeNotInProduction } from "@cosmicdrift/kumiko-framework/event-store";
import type { JobRunnerOptions } from "@cosmicdrift/kumiko-framework/jobs";
import {
  getFallbackProvider,
  type ObservabilityProvider,
} from "@cosmicdrift/kumiko-framework/observability";
import type { MasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import type {
  PageHeadMeta,
  PageHeadResolver,
  PageHeadSystemQuery,
} from "@cosmicdrift/kumiko-renderer/headless/apex";
import type { Redis } from "ioredis";
import {
  type RegisterBootAbortCleanup,
  runWithBootAbortCleanups,
} from "./boot/boot-abort-cleanups.ts";
import { runEnvGate } from "./boot/env-gate.ts";
import type { KeyedBootSeed } from "./boot/keyed-boot-seeds.ts";
import { buildEffectiveFeaturesResolver } from "./boot/shared-boot-steps.ts";
import type { DatabaseWaitClock } from "./boot/wait-for-database.ts";
import { warnIfRowLevelSecurityOff } from "./boot/warn-row-level-security-off.ts";
import type { BillingBootOption } from "./boot-options/billing-option.ts";
import type { DemoModeOption } from "./boot-options/demo-mode.ts";
import type { FileStorageBootOption } from "./boot-options/file-storage-option.ts";
import type { KmsMode } from "./boot-options/kms-mode.ts";
import type { MailBootOption } from "./boot-options/mail-option.ts";
import type { PreviewLoginOption } from "./boot-options/preview-login-option.ts";
import type { SignalsOption } from "./boot-options/process-signals.ts";
import { prodKmsModeDefault } from "./boot-options/prod-boot-defaults.ts";
import type { SearchOption } from "./boot-options/search-option.ts";
import type { ProdSeedsConfig } from "./boot-options/seed-shortcuts.ts";
import type { SystemWireDeps } from "./extra-routes-deps.ts";
import { installProcessLogger, uninstallProcessLogger } from "./process-logger.ts";
import type { PwaOptions } from "./pwa.ts";
import type { RateLimitOption } from "./rate-limit-defaults.ts";
import type { UnsubscribeOption } from "./resolve-unsubscribe-wiring.ts";
import { wireProdAuth } from "./run-prod-app-auth.ts";
import type { ConfigOverridesInput } from "./run-prod-app-boot-context.ts";
import {
  composeProdFeatures,
  type ProdBootConfig,
  type ProdComposedFeatures,
  resolveProdBootConfig,
} from "./run-prod-app-config.ts";
import { assertProdSchemaCurrent, connectProdDependencies } from "./run-prod-app-connections.ts";
import {
  buildProdEntrypointOptions,
  createProdEntrypoint,
  type ProdBoot,
  type ProdEntrypoint,
  registerProdShutdownHooks,
  runProdWireHook,
  startProdBackgroundWork,
} from "./run-prod-app-entrypoint.ts";
import { buildProdFetchHandler, createProdAppHandle } from "./run-prod-app-handle.ts";
import { buildProdRequestContext } from "./run-prod-app-request-context.ts";
import { runProdBootSeeds } from "./run-prod-app-seeds.ts";
import { prodStaticDirDefault } from "./run-prod-app-static-files.ts";
import type { SecurityHeadersOption } from "./security-headers.ts";
import type { SeedCreateFileRef } from "./seed-dispatcher.ts";

export { parseRunMode } from "./boot/env-gate.ts";
export { searchAdapterContext } from "./boot-options/search-option.ts";
export { buildBunServeOptions } from "./bun-serve-options.ts";
export { requireEnv } from "./require-env.ts";
export {
  resolveUnsubscribeWiring,
  type UnsubscribeOption,
} from "./resolve-unsubscribe-wiring.ts";
export {
  addConfigAccessorFactory,
  buildBootExtraContext,
  buildConfigOverrides,
  type ConfigOverridesInput,
  loggerFromExtraContext,
  resolveAuthMail,
} from "./run-prod-app-boot-context.ts";
export { staticCachePolicy } from "./run-prod-app-static-files.ts";

// Returned from runProdApp when KUMIKO_DRY_RUN_ENV is set AND envSource
// was passed (= test-mode). The handle is intentionally inert — listen()
// and stop() are no-ops; tests inspect the dry-run console output and
// move on.
function makeDryRunHandle(): ProdAppHandle {
  const noop = async () => {
    /* dry-run handle: no server was constructed */
  };
  return {
    // @cast-boundary dry-run-mode: no ApiEntrypoint exists because no
    // boot ran; the handle only surfaces test/CLI inspection and the
    // entrypoint is never reached by callers in dry-run.
    entrypoint: undefined as unknown as ApiEntrypoint,
    fetch: () => new Response("dry-run", { status: 503 }),
    webSocketUpgradeFetch: async () => new Response("dry-run", { status: 503 }),
    listen: noop,
    stop: noop,
  };
}

/** Wrapper API for the password-reset flow.
 *
 *  Since the delivery migration PasswordResetOptions carries `appUrl`
 *  (+ appName/locale) itself and the handler mails via ctx.notify — no
 *  sendResetEmail callback anymore. Apps pass `auth.mail` (convenience,
 *  resolveAuthMail builds the appUrl) OR an explicit block.
 *
 *  hmacSecret is optional here (unlike PasswordResetOptions): resolveAuthMail
 *  backfills it, so overriding just appUrl needs no secret of its own. */
export type PasswordResetSetup = Omit<PasswordResetOptions, "hmacSecret"> & {
  readonly hmacSecret?: string;
};

/** Wrapper API for the email-verification flow, symmetric to
 *  PasswordResetSetup (appUrl via delivery, optional hmacSecret). */
export type EmailVerificationSetup = Omit<EmailVerificationOptions, "hmacSecret"> & {
  readonly hmacSecret?: string;
};

/** Wrapper API for Magic-Link self-signup. = SignupOptions (appUrl; mail
 *  is sent through delivery/ctx.notify like reset/verify). Unlike reset/verify,
 *  there is no hmacSecret: signup tokens are opaque random values in Redis,
 *  not HMAC-signed. */
export type SignupSetup = SignupOptions;

/** Wrapper API for tenant-invite Magic-Link. = InviteOptions (appUrl; the
 *  invite mail is sent through delivery like reset/verify/signup). The
 *  framework has three accept branches; handler names are fixed in
 *  run-prod-app through AuthHandlers, as with signup. */
export type InviteSetup = InviteOptions;

/** Wrapper API for the account-unlock flow. = AccountUnlockOptions
 *  (appUrl via delivery, symmetric to PasswordResetSetup). Self-service
 *  escape hatch for accountLockout's failure counter; the lockout is always
 *  on, so `auth.mail` mounts this flow by default. */
export type AccountUnlockSetup = Omit<AccountUnlockOptions, "hmacSecret"> & {
  readonly hmacSecret?: string;
};

/** Wrapper API for the account-lockout brute-force guard on the login
 *  handler. = AccountLockoutOptions (maxFailedAttempts, lockoutDurationMinutes
 *  — no mail/appUrl fields, it doesn't mount any routes). Symmetric to
 *  RunDevAppAuthOptions.accountLockout — before this,
 *  `accountUnlock` existed on both wrappers with no way to ever set the
 *  lockout it's meant to escape. */
export type AccountLockoutSetup = AccountLockoutOptions;

/** Auth-mail convenience options shared by runProdApp and runDevApp.
 *  Wires all five mail flows from an env-based SMTP transport and default
 *  templates (see `auth.mail` and resolveAuthMail). */
export type AuthMailOptions = {
  /** App-Basis-URL inkl. Schema (z.B. "https://app.example.com"). */
  readonly baseUrl: string;
  /** App name in the password mails; without it the mails name the tenant or the brand title. */
  readonly appName?: string;
  /** Locale used by the mail templates. Default: "de". */
  readonly locale?: AuthMailLocale;
  /** "strict" blocks login until emailVerified; "off" mounts the flow without
   *  that gate. */
  readonly emailVerificationMode?: "strict" | "off";
  /** Fallback From address when the `SMTP_FROM` env var is absent; the env var
   *  takes precedence. */
  readonly from?: string;
  /** Overrides single auth paths (default DEFAULT_AUTH_PATHS). */
  readonly paths?: Partial<AuthPaths>;
  /** Reset/verify token secret, decoupled from JWT_SECRET rotation.
   *  Falls back to resolveAuthMail's call-site secret when unset. */
  readonly hmacSecret?: string;
};

export type AppRuntimeAuthOptions = {
  /** Optional override of the login error → HTTP status map. Default maps invalidCredentials to 401 and noMembership to 403. */
  readonly loginErrorStatusMap?: Readonly<Record<string, number>>;
  /** Method → QN of an anonymous write handler that verifies the identity itself
   *  and returns `{ kind: "auth-session", session }`; served by POST /auth/session-exchange. */
  readonly sessionExchangeHandlers?: Readonly<Record<string, string>>;
  /** Rate limit for POST /auth/session-exchange (IP + method, no reset). Unset reuses the login
   *  limiter; `null` disables. */
  readonly sessionExchangeRateLimit?: LoginRateLimiter | null;
  /** Wires all five mail flows (passwordReset, emailVerification, signup,
   *  invite, accountUnlock) from `auth.mail.baseUrl` plus the default paths,
   *  mailing via delivery (ctx.notify).
   *
   *  Without `SMTP_HOST` no flow is wired, since the routes would otherwise
   *  answer 500. An explicit `passwordReset`/`signup`/… block wins over the
   *  mail default for that flow.
   *
   *  Deliberately mounts signup and invite too (self-registration on); apps
   *  that want only reset and verify leave `mail` unset and wire those flows
   *  explicitly, so there is no implicit self-signup.
   *  In runDevApp the HMAC secret is the JWT_SECRET value, with a dev fallback when unset. */
  readonly mail?: AuthMailOptions;
  /** Password-reset flow. When set, /api/auth/request-password-reset +
   *  /api/auth/reset-password are mounted as public routes and the
   *  request/confirm handlers are registered (otherwise the routes answer
   *  500). Overrides the `mail` default for this flow. */
  readonly passwordReset?: PasswordResetSetup;
  /** Email-verification flow. Symmetric to passwordReset. */
  readonly emailVerification?: EmailVerificationSetup;
  /** Changing the own address by a link mailed to the new one (see
   *  AuthEmailPasswordOptions.emailChange). Only needed without `mail` and `emailVerification`. */
  readonly emailChange?: AuthEmailPasswordOptions["emailChange"];
  /** Self-signup flow (Magic-Link). When set, /api/auth/signup-request and
   *  /api/auth/signup-confirm are mounted; signup-confirm mints a JWT and
   *  cookies like a successful login (automatic login after activation). */
  readonly signup?: SignupSetup;
  /** Tenant-Invite flow (Magic-Link). When set, /api/auth/invite-accept,
   *  /api/auth/invite-accept-with-login, /api/auth/invite-signup-complete
   *  are mounted. */
  readonly invite?: InviteSetup;
  /** Account-unlock flow. When set, /api/auth/request-account-unlock
   *  + /api/auth/confirm-account-unlock are mounted. Self-service escape
   *  hatch for accountLockout's monotonic failure-counter — confirming
   *  clears the Redis lockout state, no entity write. */
  readonly accountUnlock?: AccountUnlockSetup;
  /** Brute-force guard on the login handler (maxFailedAttempts,
   *  lockoutDurationMinutes). Mounts no routes — unlike the other flows,
   *  it's a login-handler config knob, not a magic-link flow. Pair with
   *  `accountUnlock` for a self-service escape hatch. */
  readonly accountLockout?: AccountLockoutSetup;
  /** Passed to the auth-email-password feature that composeFeatures builds (see
   *  AuthEmailPasswordOptions.loginMethods); apps that build the feature themselves set it there
   *  instead. The routes follow the registered handlers, not this option. */
  readonly loginMethods?: readonly LoginMethod[];
  /** Mail link and locale of the sign-in code mail; only read with loginMethods "code". */
  readonly loginCode?: LoginCodeOptions;
  /** Passwordless sign-in links for accounts the app created (see AuthEmailPasswordOptions.loginLink).
   *  Registers issue-login-link and mounts the request, info and exchange routes. `mail` does not
   *  set it, because only the app knows who gets a link. */
  readonly loginLink?: LoginLinkOptions;
  /** Marketing-consent checkbox on the self-signup form (see AuthEmailPasswordOptions.signupConsent). */
  readonly signupConsent?: AuthEmailPasswordOptions["signupConsent"];
  /** Domain attribute for both auth cookies (see
   *  AuthRoutesConfig.cookieDomain). Set to the registrable parent
   *  domain when login and app live on different subdomains. */
  readonly cookieDomain?: string;
  /** Former cookie domains cleared on login/logout (see
   *  AuthRoutesConfig.retiredCookieDomains). */
  readonly retiredCookieDomains?: readonly string[];
  /** Server-side Origin allowlist for the CSRF guard (see
   *  AuthRoutesConfig.allowedOrigins). REQUIRED once `cookieDomain` is set —
   *  buildServer fails closed otherwise. Apex + admin host, never tenant
   *  subdomains. */
  readonly allowedOrigins?: readonly string[];
  /** Opt out of the Origin guard (see AuthRoutesConfig.unsafeSkipOriginCheck)
   *  — accept the wide-cookie CSRF risk explicitly instead of setting
   *  `allowedOrigins`. */
  readonly unsafeSkipOriginCheck?: boolean;
  /** Number of trusted reverse-proxy hops between the client and this
   *  process for client-IP derivation (see AuthRoutesConfig.trustedProxyHops)
   *  — closes the X-Forwarded-For spoofing hole on the auth rate-limiters.
   *  Falls back to the `KUMIKO_TRUSTED_PROXY_HOPS` env var when unset; both
   *  unset means 0 hops, the safe socket-only default (only the socket address
   *  counts, XFF ignored). Deprecated in favor of the top-level
   *  `trustedProxyHops` option, which wins over this and the env var.
   *  Dev usually runs unproxied, so runDevApp normally leaves it unset. */
  readonly trustedProxyHops?: number;
  /** Server-computed post-auth redirect (see AuthRoutesConfig.postAuthLanding).
   *  Result lands in the login/signup/invite response as `landingPath`; an
   *  invalid path or a throwing resolver just omits the field. */
  readonly postAuthLanding?: PostAuthLandingResolver;
};

export type RunProdAppAuthOptions = AppRuntimeAuthOptions & {
  /** Initial admin user with a password, seeded once (idempotent — re-boots
   *  check first whether the email is already in the users table). Optional:
   *  passwordless setups provision their first admins via `runBootstrap`
   *  (invitation, global role granted on accept) instead. */
  readonly admin?: SeedAdminOptions;
  /** Secure flag for the session cookies (see AuthRoutesConfig.secureCookies).
   *  Defaults to true; set false only for plain-HTTP runs on a non-localhost host. */
  readonly secureCookies?: boolean;
  /** Canonical public origin for the default Origin guard (see
   *  AuthRoutesConfig.publicOrigin). Defaults to the origin of
   *  `mail.baseUrl`, then of the APP_BASE_URL env. */
  readonly publicOrigin?: string;
};

/** Hook for app-specific seeding — runs after the admin (when auth is
 *  active). Each seed is responsible for its own idempotence (seeds are
 *  expected to check "is my row already there?" before inserting). Write
 *  through `dispatcher.write(...)` rather than `db` so projections and
 *  hooks run; `registry` is the boot registry. */
export type ProdSeedDeps = {
  db: import("@cosmicdrift/kumiko-framework/db").DbConnection;
  registry: import("@cosmicdrift/kumiko-framework/engine").Registry;
  dispatcher: import("@cosmicdrift/kumiko-framework/pipeline").Dispatcher;
  /** Stores bytes as a fileRef of `tenantId` (same validation and storage
   *  layout as POST /files) without a helper write handler. */
  createFileRef: SeedCreateFileRef;
  /** Present when a master key is configured: decrypts the same keys the handlers do, so a seed need not resolve the KEK itself. */
  masterKeyProvider?: import("@cosmicdrift/kumiko-framework/secrets").MasterKeyProvider;
  configEncryption?: import("@cosmicdrift/kumiko-framework/secrets").EnvelopeCipher;
};

export type ProdSeedFn = (deps: ProdSeedDeps) => Promise<void>;

/** A seed that runs on every boot until `run` resolves "done"; "retry" or a throw runs it again on
 *  the next boot. The marker is a `boot-seed:<key>` row in kumiko_es_operations (no app migration).
 *  Keys must be unique per app; renaming a key runs the seed again. */
export type ProdKeyedSeed = KeyedBootSeed<[ProdSeedDeps]>;

export type ProdSeedEntry = ProdSeedFn | ProdKeyedSeed;

/** Dependencies passed to the `extraContext` and `anonymousAccess` factories.
 *  The returned config can close over them, for example a TenantResolver that
 *  queries `db` or an extra-context provider that publishes SSE events. The
 *  shape matches setupTestStack so test and production wiring remain aligned. */
export type RunProdAppDeps = {
  readonly db: import("@cosmicdrift/kumiko-framework/db").DbConnection;
  readonly redis: Redis;
  readonly registry: import("@cosmicdrift/kumiko-framework/engine").Registry;
  readonly sseBroker: SseBroker;
  /** The env the boot runs on: process env or `envSource`, with the boot-option defaults (e.g. `fileStorage`) underneath. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Present when a master key is configured; the same keyring the handlers use. */
  readonly masterKeyProvider?: import("@cosmicdrift/kumiko-framework/secrets").MasterKeyProvider;
  readonly configEncryption?: import("@cosmicdrift/kumiko-framework/secrets").EnvelopeCipher;
};

export type AnonymousAccessOption =
  | import("@cosmicdrift/kumiko-framework/api").AnonymousAccessConfig
  | ((deps: RunProdAppDeps) => import("@cosmicdrift/kumiko-framework/api").AnonymousAccessConfig);

export type ExtraContextOption =
  Record<string, unknown> | ((deps: RunProdAppDeps) => Record<string, unknown>);

/** Per-host routing decision for the staticDir fallback, returned from
 *  hostDispatch. Three modes:
 *    - "html": serve a specific HTML file (relative to staticDir), optionally
 *      with CSP. HTML never carries a schema — createKumikoApp fetches it
 *      itself from the authenticated GET /api/schema, after the
 *      clientFeature gates (auth) let it through.
 *    - "redirect": 301/302 to the given location.
 *    - "not-found": reject (e.g. unknown subdomain) with a plain 404, or —
 *      with `file` (+ optional `csp`) — serve that page with status 404.
 *
 *  Only consulted when the path would otherwise fall through to the HTML
 *  fallback — i.e. for "/", "/index.html", or SPA routes that neither Hono
 *  matches nor a concrete disk file. Asset paths (/assets/*) and API paths
 *  run independent of the host. */
export type HostDispatchResult =
  | {
      readonly kind: "html";
      readonly file: string;
      readonly csp?: string;
    }
  | { readonly kind: "redirect"; readonly to: string; readonly status?: 301 | 302 }
  | { readonly kind: "not-found"; readonly file?: string; readonly csp?: string };

export type HostDispatchFn = (
  req: {
    readonly host: string;
    readonly path: string;
    /** Query string incl. leading `?`, `""` if none. Redirects that
     *  route the path to a different host (e.g. auth routes with
     *  `?token=` from old mail links) MUST append it to `to`. */
    readonly search: string;
  },
  /** `systemQuery` runs as the anonymous role (like PageHeadSystemQuery) —
   *  hostDispatch is reachable by any public visitor, same access gate as a
   *  real anonymous request. Lets a Multi-Tenant hostDispatch look up the
   *  tenant for a subdomain instead of needing its own db handle. */
  deps: {
    readonly systemQuery: PageHeadSystemQuery;
    /** Raw `sha256-…` hashes of the build's inline scripts (csp-hashes.json), for a per-host CSP without 'unsafe-inline'. */
    readonly cspScriptHashes: readonly string[];
  },
) => HostDispatchResult | Promise<HostDispatchResult>;

// PageHeadMeta/PageHeadResolver/PageHeadSystemQuery moved to
// @cosmicdrift/kumiko-renderer/headless/apex — runDevApp needs
// the same types and the same resolve+inject function runProdApp uses, and
// headless is where renderApexHeadTags already lives. Re-exported here so
// existing subpath-imports (`@cosmicdrift/kumiko-server-runtime/run-prod-app`)
// keep working unchanged.
export type { PageHeadMeta, PageHeadResolver, PageHeadSystemQuery };

export type AppRuntimeOptions = {
  /** App-specific features. config/user/tenant/auth-email-password are
   *  auto-mixed when `auth:` is set — don't add them yourself. */
  readonly features: readonly FeatureDefinition[];
  /** Opt-in boot-validator warnings — see ValidateBootOptions. */
  readonly validateBootOptions?: ValidateBootOptions;
  /** One table block for every list of all composed features, see ComposeFeaturesOptions.listDefaults. */
  readonly listDefaults?: ListDefaultsOptions;
  /** Extra row actions of the /members screen when tenant is auto-mounted, see ComposeFeaturesOptions.memberRowActions. */
  readonly memberRowActions?: readonly RowAction[];
  /** See TenantFeatureOptions.additionalMemberDirectoryRoles. */
  readonly additionalMemberDirectoryRoles?: readonly string[];
  /** Row level security mode of every connection; pass `appConfig.rowLevelSecurity`. Default "on". runDevApp applies it to the dev stack too, so tenant-isolation bugs show up in development. */
  readonly rowLevelSecurity?: RowLevelSecurityMode;
  /** Per-request head-metadata resolver (Open-Graph/title/description) for
   *  the static-fallback HTML shell — see `PageHeadResolver`. Consulted on
   *  the same two HTML-serving paths as `hostDispatch` (host-dispatched
   *  HTML + the default single-app index.html), right before the response
   *  is sent. On error, `null`, or a resolve time over 300ms, the shell
   *  ships unchanged with status 200 — this must never turn into a 500 or
   *  a blank page. `systemQuery` inside the resolver runs as the
   *  anonymous role (not system) — the resolver is reachable by any
   *  public visitor, same access gate as a real anonymous request. */
  readonly resolvePageHead?: PageHeadResolver;
  /** Installable web app: serves `/manifest.webmanifest` and `/sw.js`, adds the manifest,
   *  theme-color and apple-touch tags to every HTML shell of `staticDir`, and the web client
   *  then registers the service worker and offers a one-time install hint. Requires
   *  `staticDir`. Pass the same value to `runDevApp`. Unset: none of this happens. */
  readonly pwa?: PwaOptions;
  /** Boot default locale (BCP-47) for ctx.locale when the request carries
   *  no locale signal. Merged into AppContext before extraContext (app wins). */
  readonly defaultLocale?: string;
  /** Most sends per hour for each channel and administration (mail, push, chat; mails to a bare
   *  address count too). Over it a send is logged as skipped (`rate_limited`). Security mails such
   *  as sign-in codes and the app entry neither count nor stop. Default: no limit. A positive whole
   *  number; boot fails otherwise. */
  readonly deliveryMaxPerHour?: number;
  /** MasterKeyProvider replacing the env KEK (`KUMIKO_SECRETS_MASTER_KEY_V<n>`)
   *  for `ctx.services.secrets`, encrypted config keys and `encrypted: true` entity
   *  fields. Default: `createEnvMasterKeyProvider`. Use it for KMS backends
   *  (AWS/GCP/Azure); with it set, `KUMIKO_SECRETS_MASTER_KEY_V1` is not
   *  required in the env. */
  readonly masterKey?: MasterKeyProvider;
  /** 32-byte base64 key for blind-index HMACs on `lookupable` fields
   *  (env: KUMIKO_BLIND_INDEX_KEY, `openssl rand -base64 32`). It is separate
   *  from PLATFORM_KEK and not part of the KmsAdapter contract. It is required
   *  when `kms` is set and a feature declares lookupable fields; otherwise
   *  equality lookups on ciphertext, such as login by email, fail and boot
   *  aborts. */
  readonly blindIndexKey?: string;
  /** Short form over `kms` / `blindIndexKey` / `allowPlaintextPii` that wires
   *  the subject-key KMS from the env; not combinable with them. Unset: `"optional"`
   *  with `NODE_ENV=production` unless `kms` / `blindIndexKey` / `allowPlaintextPii`
   *  is passed; otherwise no KMS unless `kms` is passed, and the PII boot gate aborts
   *  when PII fields exist without one. See `KmsMode`.
   *  In runDevApp it replaces the dev KMS default and cannot be combined with `kms` / `blindIndexKey`.
   *  @example
   *  kmsMode: "required" */
  readonly kmsMode?: KmsMode;
  /** App-wide mail transport: mounts `channel-email` and wires the `auth.mail`
   *  flows without an `SMTP_HOST` probe. See `MailBootOption`.
   *  @example
   *  mail: { transport: "smtp-env", from: "Acme <noreply@acme.example>" } */
  readonly mail?: MailBootOption;
  /** File provider for `file-foundation` plus the `FILE_STORAGE_PROVIDER`
   *  default. See `FileStorageBootOption`.
   *  @example
   *  fileStorage: { provider: "auto" } */
  readonly fileStorage?: FileStorageBootOption;
  /** Meilisearch for the search adapter from MEILI_URL and MEILI_MASTER_KEY, both required. Replaces a
   *  `searchAdapter` in `extraContext`; setting both aborts the boot.
   *  @example
   *  search: { provider: "meili-env" }
   *
   *  `"none"`: the app has no search backend in any process (no `searchAdapter` in `extraContext`),
   *  so no search docs can be orphaned and the stream-tenant backfill runs without a reindex. Unset:
   *  a process without a search adapter defers the backfill of searchable entities to one that has
   *  it. Combining `"none"` with a `searchAdapter` fails the boot. Must match the worker process. */
  readonly search?: SearchOption;
  /** Billing: `subscription-stripe` and/or `subscription-paddle` plus one tier-syncing webhook
   *  route. Needs `billing-foundation` and `tier-engine`. See `BillingBootOption`.
   *  @example
   *  billing: { stripe: { priceToTier: { [env.STRIPE_PRICE_PRO]: "pro" } }, defaultTier: "free" } */
  readonly billing?: BillingBootOption;
  /** Global operator switches: mounts `feature-toggles` and layers them over the tier resolver, so
   *  an operator can switch a feature off for every tenant. */
  readonly featureToggles?: boolean;
  /** Live-demo mode: read-only gate in the fetch chain plus the anonymous
   *  `GET /demo-mode` route. See `DemoModeOption`.
   *  @example
   *  demoMode: { readOnly: env.DEMO_READ_ONLY === "true", notice: { text: { en: "Read-only demo" } } } */
  readonly demoMode?: DemoModeOption;
  /** Studio preview login: `GET /__kumiko/preview-login?exp=&sig=` signs the bootstrap owner in when `sig` is
   *  HMAC-SHA256(loginKey, "kumiko-preview-login:" + exp) and exp lies at most ~90 s ahead. No route when unset or
   *  `loginKey` is empty. The owner is the account of `KUMIKO_BOOTSTRAP_ADMIN_EMAIL`.
   *  In runDevApp the owner falls back to the dev admin when that env var is unset. */
  readonly previewLogin?: PreviewLoginOption;
  /** Declarative HTTP-routes outside the /api/write|query|batch pipeline —
   *  each entry declares its access tier (`entry`: "anonymous" | "user" |
   *  "signature"), buildServer wires the matching guard + deps. Mounted
   *  inside buildServer, right after the r.httpRoute loop, before seeds. */
  readonly extraRoutes?: readonly ExtraRouteDefinition[];
  /** Framework-managed unsubscribe links. Mounts `createUnsubscribeRoutes({ secret })` and makes
   *  delivery sign `data.unsubscribeUrl` (path `DELIVERY_UNSUBSCRIBE_PATH`) for every email
   *  notification declared with `unsubscribe: true`, for user and `route` recipients; a link the
   *  caller put into `data.unsubscribeUrl` wins. `secret` must be dedicated (≥32 chars), not the
   *  session JWT secret. Links point at the origin of `auth.publicOrigin`, then `auth.mail.baseUrl`,
   *  then the `APP_BASE_URL` env; with none of them no link is added (boot warning). Address
   *  recipients need a blind-index key, otherwise they get no link. Do not also mount
   *  `createUnsubscribeRoutes` via `extraRoutes`. `tenantOrigin` points a tenant's links at
   *  its own subdomain or custom domain (the host must serve this app's `/api` routes, and
   *  the callback must only return a verified, active domain, else null: the link carries a bearer
   *  token a stale domain's new owner would receive); null,
   *  a throw or a non-https value fall back to the app origin. The link carries the mail's
   *  locale, so the confirmation pages speak the mail's language. An app reacts to an address
   *  opt-out with an `r.job` triggered on `DeliveryHandlers.unsubscribeAddress`.
   *  `settingsUrl` is the absolute address of the app's notification settings; mails of the catalog
   *  (and the collected mail) then end with a "change notifications" link. */
  readonly unsubscribe?: UnsubscribeOption;
  /** Hook for app-wired co-running components that need the system-write
   *  dispatcher (e.g. wiring a webhook plugin's system-scoped secrets, or
   *  starting a co-running supervisor) — runs after buildServer, before
   *  seeds, with NO `app` (routes are declared via `extraRoutes`, not
   *  wired here). */
  readonly wire?: (deps: SystemWireDeps) => void | Promise<void>;
  /** App-level config values (tenant model, branding, seo ...) keyed by the qualified config
   *  key. Validated against the registered keys at boot; they win over the key's env variable
   *  and sit below tenant and user values. */
  readonly appOverrides?: ConfigOverridesInput;
  /** Override `process.env` for env-validation. Default: `process.env`.
   *  Tests use this to feed crafted env-maps without polluting the
   *  global. */
  readonly envSource?: Record<string, string | undefined>;
  /** Number of trusted reverse-proxy hops for client-IP resolution — 1:1
   *  durchgereicht an `buildServer`s
   *  top-level `ServerOptions.trustedProxyHops`. Wins over the deprecated
   *  `auth.trustedProxyHops` and `KUMIKO_TRUSTED_PROXY_HOPS`. Default 0 =
   *  trust no proxy header, only the socket address (or "unknown") counts.
   *  Dev usually runs unproxied, so runDevApp normally leaves it unset. */
  readonly trustedProxyHops?: number;
  /** Links the app's own error reasons to its own docs (`docsUrl` in error responses); framework reasons keep the framework docs link. `{ page }` links every error to that page. */
  readonly errorDocs?: ErrorDocsConfig;
};

export type RunProdAppOptions = AppRuntimeOptions & {
  /** Listen-Port. Default 3000 (or $PORT). */
  readonly port?: number;
  /** Ceiling Bun.serve buffers a request body to before any app-level
   *  body-limit middleware runs. Default is derived from `createFilesFeature`'s
   *  configured `maxUploadSize`/field `maxSize` (see
   *  resolveDerivedMaxRequestBodySize in bun-serve-options.ts) — override
   *  only for a custom ceiling unrelated to that config. */
  readonly maxRequestBodySize?: number;
  /** Auth-mode: standard features + routes wired, admin seeded. */
  readonly auth?: RunProdAppAuthOptions;
  /** Custom seed functions, run after the admin seed (when auth-mode). The
   *  object form adds the declarative demo-tenant / demo-admin / sysadmin
   *  seeds from the env and takes the functions under `run`; see
   *  `ProdSeedsConfig`.
   *  @example
   *  seeds: { demoTenant: { key: "demo", name: "Demo" }, sysadminFromEnv: true, run: [seedDemoData] } */
  readonly seeds?: readonly ProdSeedEntry[] | ProdSeedsConfig;
  /** Path to the seeds directory for ES operations and seed migrations
   *  (file-based like drizzle-migrate). When set and KUMIKO_SKIP_ES_OPS != "1",
   *  runProdApp scans it for `<id>.ts` files, diffs them against the
   *  kumiko_es_operations table, and runs pending operations in a transaction. */
  readonly seedsDir?: string;
  /** Anonymous access for public endpoints (same shape as runDevApp).
   *  Accepts either a static config object or a factory
   *  `({db, redis, registry}) => Config`, called once at boot after
   *  db/redis/registry have been constructed. The factory can close over these
   *  dependencies so a TenantResolver can look up a subdomain in the database. */
  readonly anonymousAccess?: AnonymousAccessOption;
  /** Static-file root for HTML / assets. Served on the catch-all route
   *  for any path that doesn't match an /api/ handler. Use this for the
   *  public status page HTML, embed widget JS, etc.
   *  Unset with `NODE_ENV=production`: `"./dist"` when that folder exists. */
  readonly staticDir?: string;
  /** Host-aware routing hook for multi-tenant + multi-app deployments
   *  (e.g. publicstatus's `<sub>.publicstatus.eu` (public page) +
   *  `admin.publicstatus.eu` (admin UI) + `publicstatus.eu` (apex/
   *  marketing) in the SAME container).
   *
   *  Called when the staticDir fallback would generate an HTML response
   *  (root or SPA route). Default behavior without hostDispatch: index.html
   *  (single-app), no schema.
   *
   *  Schema safety: HTML (per-host as well as single-app) never carries an
   *  AppSchema — createKumikoApp fetches it via GET /api/schema, which sits
   *  behind the auth middleware and only serves non-anonymous, signed-in
   *  users. Per-host CSP headers can additionally restrict asset paths. */
  readonly hostDispatch?: HostDispatchFn;
  /** Path to kumiko/migrations for the boot gate. Default "./kumiko/migrations"
   *  relative to the process cwd. Boot throws SchemaDriftError on pending
   *  migrations or missing tables. `false` disables the gate for setups that
   *  run their own schema check. */
  readonly migrations?: { readonly dir: string } | false;
  /** Extra AppContext keys. Framework defaults are added at boot beneath the
   *  factory values; app values always win:
   *    - `templateResolver` (createTemplateResolverApi(db, registry)), always
   *    - `secrets` (createSecretsContext), only when the `secrets` feature is
   *      mounted (no KEK env requirement otherwise)
   *    - `configResolver`, in auth mode (env-config-overrides)
   *  Accepts a static object or a factory
   *  `({db, redis, registry}) => Record<string, unknown>`, like `anonymousAccess`. */
  readonly extraContext?: ExtraContextOption;
  /** Subject-key adapter for crypto-shredding (GDPR Art. 17). When set, it is
   *  exposed to feature code as `ctx.services.kms`, and boot checks its health so the app
   *  cannot start against an unreachable KMS. Without an adapter,
   *  crypto-shredding remains disabled. */
  readonly kms?: KmsAdapter;
  /** Replaces the real clock, sleep and log sink of the boot backoff for the database, KMS and
   *  seed waits; tests use it to run the retry path without real waiting. */
  readonly databaseWait?: DatabaseWaitClock;
  /** Upper bound for waiting on Redis at boot before the start aborts; default 10 s. */
  readonly redisReadyTimeoutMs?: number;
  /** Explicit opt-out from the strict PII boot gate. Features may declare
   *  pii/userOwned/tenantOwned fields without a provisioned `kms`; those fields
   *  remain plaintext in rows and events, and GDPR erasure through
   *  crypto-shredding is unavailable. The value records the reason for the
   *  audit trail (for example, "kms rollout pending"). Without this flag and
   *  without `kms`, boot aborts. */
  readonly allowPlaintextPii?: string;
  /** SIGTERM/SIGINT handling of `listen()`: stops HTTP, then drains
   *  jobs via `stop()` within one budget (default 25 s: 5 s HTTP grace, 15 s job
   *  drain, 5 s for audit flush and connection close), exits 0, or 1 when the drain fails or times out. `false`
   *  leaves the signals to the app.
   *  @example
   *  signals: { drainTimeoutMs: 10_000 } */
  readonly signals?: SignalsOption;
  /** Deploy topology. Default `true` (single container): this process runs
   *  HTTP, both job lanes (api + worker) and the event dispatcher (MSP apply)
   *  inline via `createAllInOneEntrypoint`. Worker-lane crons (e.g. the data
   *  export `run-export-jobs`, default `runIn:"worker"`), the delivery jobs
   *  `delivery.render`/`delivery.send` (worker lane; mail, push and chat
   *  delivery) and r.multiStreamProjection then run without a separate worker.
   *
   *  Set `false` ONLY with a dedicated worker deployment: this process then
   *  runs API-only (`createApiEntrypoint`) and no longer applies worker-lane
   *  jobs or MSPs locally. The worker has to take them over, otherwise export
   *  jobs and queued delivery attempts (email/push/chat) stay pending and the
   *  read side stays empty (2026-06-11 incident class). */
  readonly runSingleInstance?: boolean;
  /** With `runSingleInstance: false`: the worker mounts the same mail / fileStorage features
   *  (its own boot options or by hand), so the boot warning about them stays silent. */
  readonly workerMountsFeatures?: boolean;
  /** Job settings. Jobs a feature registers with `r.job(...)` are wired
   *  automatically (see runSingleInstance). */
  readonly jobs?: {
    /** BullMQ-Queue-Prefix (default "kumiko"). */
    readonly queueNamePrefix?: string;
    /** Source of active tenant ids for `perTenant: true` jobs. Omit when the
     *  tenant feature is mounted — the framework then resolves tenants on
     *  its own via that feature's active-tenant-ids query. Only needed when
     *  the app manages tenants outside that feature. */
    readonly getActiveTenantIds?: JobRunnerOptions["getActiveTenantIds"];
  };
  /** Event dispatcher (MSP application) in the API process. Enabled by default
   *  because the single-container deployment has no separate worker process to
   *  apply multiStreamProjections. Set `disabled: true` only when a dedicated
   *  worker process takes over the dispatcher. */
  readonly eventDispatcher?: {
    readonly disabled?: boolean;
    /** Dispatcher-loop polling interval (default: see createEventDispatcher).
     *  The dispatcher listens for new events via LISTEN; without this option it
     *  only polls once per second as a safety net. */
    readonly pollIntervalMs?: number;
  };
  /** When true (default), Bun.serve is started before runProdApp resolves —
   *  the common case: `await runProdApp({...})` boots the server and the
   *  process stays up listening on PORT. Set to false in tests that drive
   *  the fetch-handler directly (Bun.serve isn't available under vitest +
   *  node), then call handle.listen() manually if needed. */
  readonly autoListen?: boolean;
  /** Composed Zod-schema for env-validation (from `composeEnvSchema({
   *  core, features, extend })` in @cosmicdrift/kumiko-framework/env):
   *  - `process.env` is parsed against it BEFORE any boot work; missing
   *    or invalid vars throw a `KumikoBootError` listing ALL problems
   *    at once (not first-fail).
   *  - `KUMIKO_DRY_RUN_ENV=human|json|pulumi|k8s` introspects the schema
   *    and prints the env-var inventory, then exits without booting.
   *  - `KUMIKO_DRY_RUN_ENV=boot` prints a per-variable table. With required
   *    values missing it exits 0 without validating the feature wiring; an
   *    invalid value exits 1; a complete env runs the boot validators. */
  readonly envSchema: ComposedEnvSchema;
  /** Prefix for `pulumi config set <prefix><CamelCase(VAR)>` in dry-run
   *  output and boot-error suggestions. Without this, suggestions use
   *  bare `camelCase(VAR)` and ops has to guess the app prefix. */
  readonly pulumiPrefix?: string;
  /** Handler for KumikoBootError. Default: print formatted error to
   *  stderr and `process.exit(1)` so the container restarts with a
   *  visible log line. Override in tests that drive runProdApp directly
   *  (avoid the exit). Return type is `void` rather than `never` to keep
   *  test-overrides honest — if a reporter returns, runProdApp falls
   *  through to a regular `throw err` as the safety net. */
  readonly bootErrorReporter?: (err: KumikoBootError) => void;
  /** Observability provider (tracer and meter). Default: Noop, with no overhead
   *  or `/metrics` endpoint. Supply a provider based on
   *  `createPrometheusMeter()` together with `metrics` to expose `/metrics`. */
  readonly observability?: ObservabilityProvider;
  /** Enables the `/metrics` endpoint in OpenMetrics format. Without a
   *  PrometheusMeter-based `observability` provider, `/metrics` returns 503
   *  with a misconfiguration message instead of real metrics. */
  readonly metrics?: import("@cosmicdrift/kumiko-framework/api").ServerOptions["metrics"];
  /** L1 (global per-IP limit) + L2 (auth endpoints) rate-limit middleware, passed
   *  to `buildServer`'s `ServerOptions.rateLimit`. Without a value L1 allows 600/60 s
   *  and L2 30/60 s; a partial value overrides only the fields it names, `false`
   *  (whole option or one layer) switches it off. Behind a reverse proxy the
   *  client-IP key needs `trustedProxyHops`, otherwise all clients share one bucket. */
  readonly rateLimit?: RateLimitOption;
  /** Default security headers on every response (HSTS, X-Frame-Options,
   *  X-Content-Type-Options, Referrer-Policy, Content-Security-Policy with
   *  the build's inline-script hashes). Headers already set by a response
   *  (e.g. hostDispatch's per-host CSP) are never overridden. `false`
   *  disables the whole block; per-header overrides via the object form —
   *  see SecurityHeadersOption. */
  readonly securityHeaders?: SecurityHeadersOption;
};

export type ProdAppHandle = {
  /** The composed entrypoint — AllInOne (runSingleInstance, default) or
   *  Api-only (runSingleInstance:false). In KUMIKO_DRY_RUN_ENV mode WITH
   *  `envSource` injected (test path), no boot ran and this slot is an
   *  undefined-cast — do not access. Production dry-run hits
   *  `process.exit(0)` before returning a handle. */
  readonly entrypoint: ApiEntrypoint | AllInOneEntrypoint;
  /** The fetch-handler — wired into Bun.serve in production, called
   *  directly in tests. Composes Hono + static-fallback. Apps with
   *  `autoListen: false` that call `Bun.serve` themselves must pass the
   *  2nd arg from `server.requestIP(req)?.address`, extracted in their
   *  outermost Bun fetch callback — `requestIP` only resolves for Bun's
   *  original Request instance, never a cloned/rebuilt one. */
  readonly fetch: (req: Request, socketAddress?: string) => Promise<Response> | Response;
  /** Serves WebSocket-upgrade requests (r.webSocketRoute) with Bun's original
   *  Request. Apps with `autoListen: false` that run their own `Bun.serve`
   *  must pass it as `{ upgradeFetch }` in the 4th argument of `buildBunServeOptions` to get
   *  WebSockets; `listen()` already wires it. */
  readonly webSocketUpgradeFetch: (req: Request, env: KumikoServeEnv) => Promise<Response>;
  /** Active Bun-server (only set when listen() was called — tests skip
   *  listen() because Bun.serve isn't available under vitest/node). */
  server?: ReturnType<typeof Bun.serve>;
  /** Bind to PORT and start serving. Production calls this; tests don't. */
  readonly listen: (port?: number) => Promise<void>;
  readonly stop: () => Promise<void>;
};

export async function runProdApp(options: RunProdAppOptions): Promise<ProdAppHandle> {
  return runWithBootAbortCleanups((register) => bootProdApp(options, register));
}

function withProdDefaults(rawOptions: RunProdAppOptions): RunProdAppOptions {
  const defaultsEnv = rawOptions.envSource ?? process.env;
  const kmsMode = prodKmsModeDefault(rawOptions, defaultsEnv);
  const staticDir = prodStaticDirDefault(rawOptions.staticDir, defaultsEnv);
  return {
    ...rawOptions,
    ...(kmsMode !== undefined && { kmsMode }),
    ...(staticDir !== undefined && { staticDir }),
  };
}

// C1 boot-mode exit: validators ran + registry built; no DB/Redis client is constructed at
// all on this path (an eager `new Redis(...)` would open a TCP connect just to drop it).
async function finishBootModeRun(
  options: RunProdAppOptions,
  config: ProdBootConfig,
  composed: ProdComposedFeatures,
): Promise<ProdAppHandle> {
  // biome-ignore lint/suspicious/noConsole: boot-mode output IS the deliverable
  console.log(
    `[runProdApp] boot validation OK (${composed.features.length} features, ${composed.registry.features.size} registry entries)`,
  );
  await config.bootKms.close();
  uninstallProcessLogger();
  if (options.envSource === undefined) {
    process.exit(0);
  }
  return makeDryRunHandle();
}

async function checkProdDatabase(
  { options, config, composed, connections }: ProdBoot,
  log: ReturnType<typeof installProcessLogger>,
) {
  const { features, registry } = composed;
  // Tier-composition auto-wire: if a feature carries a tenantTierResolver extension, the
  // resolver is built here, before the dispatcher exists. The app author only mounts
  // `createTierEngineFeature(opts)`; the framework does the wiring.
  const effectiveFeatures = await buildEffectiveFeaturesResolver({
    features,
    featureToggles: config.bootOptionWiring.featureToggles,
    db: connections.db,
    registry,
    cacheSync: connections.cacheSync,
  });
  await assertProdSchemaCurrent(connections.db, options.migrations, log, features, registry);
  await assertRowLevelSecurityBootState(
    connections.db,
    config.rowLevelSecurity,
    knownTablesOf(features),
  );
  warnIfRowLevelSecurityOff(config.rowLevelSecurity, log);
  return effectiveFeatures;
}

async function startProdEntrypoint(
  boot: ProdBoot,
  effectiveFeatures: Awaited<ReturnType<typeof checkProdDatabase>>,
  registerAbortCleanup: RegisterBootAbortCleanup,
): Promise<ProdEntrypoint> {
  const { options, config, composed, connections } = boot;
  const requestContext = await buildProdRequestContext(options, config, composed, connections);
  const { ownedRedisSseBroker } = requestContext;
  if (ownedRedisSseBroker) registerAbortCleanup(() => ownedRedisSseBroker.close());
  const authWiring = await wireProdAuth(
    config,
    composed,
    connections,
    effectiveFeatures,
    (options.observability ?? getFallbackProvider()).meter,
  );
  const entrypointOptions = buildProdEntrypointOptions(boot, {
    requestContext,
    authWiring,
    effectiveFeatures,
  });
  const entrypoint = createProdEntrypoint(boot, entrypointOptions);
  // Runs before the pools close, so no job or event is still being worked on then.
  registerAbortCleanup(() => entrypoint.stop());
  registerProdShutdownHooks(entrypoint, connections.cacheSync, ownedRedisSseBroker);
  await runProdWireHook(boot, entrypoint);
  await runProdBootSeeds(
    { ...boot, requestContext },
    entrypoint,
    entrypointOptions.dispatcherOptions,
  );
  await startProdBackgroundWork(entrypoint, boot, requestContext.extraContext);
  return entrypoint;
}

async function bootProdApp(
  rawOptions: RunProdAppOptions,
  registerAbortCleanup: RegisterBootAbortCleanup,
): Promise<ProdAppHandle> {
  assertSeedModeNotInProduction();
  const options = withProdDefaults(rawOptions);
  // 0. Env-Schema validation + dry-run modes. Runs FIRST so:
  //    - operators can introspect env-requirements without a real boot
  //      (no DB connection needed, KUMIKO_DRY_RUN_ENV=… → render + exit)
  //    - missing/invalid env-vars produce a structured KumikoBootError
  //      with ALL problems aggregated (not first-fail), before we waste
  //      seconds on a Postgres connection that was never configured.
  //
  //    The dry-run exits sit before every other env read (KEK decrypt,
  //    JWT secret, MFA token secrets), so a build pipeline without deploy
  //    secrets can run them.
  //
  //    Ordering invariant: this step runs BEFORE the Temporal polyfill,
  //    so env-schemas MUST use only Temporal-free Zod types. Don't author
  //    `z.iso.date()`/`Temporal.Instant` fields on env-vars — they'd crash
  //    at parse-time before the polyfill loads. Plain strings + .regex /
  //    .min / .email / .url cover every env-var shape we've actually
  //    needed in 9.1's audit (37 references, 25 distinct vars).
  const envGate = await runEnvGate(options, "runProdApp");
  if (envGate.kind === "stopped") return makeDryRunHandle();
  const { runMode, decryptedEnvSource } = envGate;
  const log = installProcessLogger(options.extraContext, "runProdApp");

  const config = await resolveProdBootConfig(
    options,
    decryptedEnvSource,
    log,
    registerAbortCleanup,
  );
  const composed = composeProdFeatures(options, config, log);

  if (runMode === "boot") return finishBootModeRun(options, config, composed);

  const connections = await connectProdDependencies(
    config,
    composed.registry,
    log,
    registerAbortCleanup,
    options.databaseWait,
    options.redisReadyTimeoutMs,
  );
  const boot: ProdBoot = { options, config, composed, connections };
  const effectiveFeatures = await checkProdDatabase(boot, log);
  const entrypoint = await startProdEntrypoint(boot, effectiveFeatures, registerAbortCleanup);

  const fetch = await buildProdFetchHandler(options, config, entrypoint);

  // Mark lifecycle ready — health/ready flips to 200 after this.
  entrypoint.lifecycle.markReady();

  const handle = createProdAppHandle({
    options,
    config,
    composed,
    connections,
    entrypoint,
    fetch,
    log,
  });

  // Auto-listen unless explicitly suppressed (tests pass autoListen:
  // false because Bun.serve isn't available under vitest/node).
  // Production path: `await runProdApp({...})` and the server is up.
  if (options.autoListen !== false) {
    await handle.listen();
  }

  return handle;
}
