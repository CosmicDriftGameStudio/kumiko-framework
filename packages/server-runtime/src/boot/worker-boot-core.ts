// Shared boot core of the HTTP-less processes (runWorkerApp, runBootstrap):
// env fail-fast, Temporal polyfill, composeFeatures/registry, PII invariants,
// dry-run exit, KMS health gate, connections, schema-drift gate, boot-crypto
// and extraContext. Both processes must write rows the API can read, so they
// share every step that decides ciphers, blind indexes and config encryption.

import type { AuthEmailPasswordOptions } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { createDefaultSseBroker, loadJwtSecretOrKeyring } from "@cosmicdrift/kumiko-framework/api";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  resolvePlatformKeks,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  assertRowLevelSecurityBootState,
  configureEntityFieldEncryption,
  type DbConnection,
  knownTablesOf,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createRegistry,
  type FeatureDefinition,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createWorkerEntrypoint,
  type WorkerEntrypoint,
} from "@cosmicdrift/kumiko-framework/entrypoint";
import { DEFAULT_ROW_LEVEL_SECURITY_MODE } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { maintenanceWindowFromEnv } from "@cosmicdrift/kumiko-framework/jobs";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  assertKumikoSchemaCurrent,
  assertNoOpenPendingRebuilds,
  SchemaDriftError,
} from "@cosmicdrift/kumiko-framework/migrations";
import { createEventDedup, createIdempotencyGuard } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createRedisCacheSyncBus,
  redisClientOptionsFromEnv,
  redisNamespaceFromEnv,
} from "@cosmicdrift/kumiko-framework/redis";
import type { SearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import type { EnvelopeCipher, SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { Redis } from "ioredis";
import type { FeatureTogglesWiring } from "../boot-options/feature-toggles-option.ts";
import { readShutdownDrainTimeoutMs } from "../boot-options/process-signals.ts";
import { searchAdapterContext } from "../boot-options/search-option.ts";
import { composeFeatures } from "../compose-features.ts";
import { assertPiiBootInvariants } from "../pii-boot-gate.ts";
import { readEnv, requireEnv } from "../require-env.ts";
import { resolveUnsubscribeWiring } from "../resolve-unsubscribe-wiring.ts";
import {
  addConfigAccessorFactory,
  buildBootExtraContext,
  loggerFromExtraContext,
} from "../run-prod-app-boot-context.ts";
import type { RunWorkerAppOptions, WorkerDeps } from "../run-worker-app.ts";
import { resolveBootCrypto } from "./boot-crypto.ts";
import { jobRunLoggerCallbacks } from "./job-run-logger.ts";
import { INSTANCE_ID_ENV } from "./record-app-started-on-boot.ts";
import {
  buildEffectiveFeaturesResolver,
  openDatabasePools,
  validateBootAndWarnTz,
  waitForKmsHealthy,
} from "./shared-boot-steps.ts";
import { WAIT_FOR_DATABASE_DEADLINE_MS, waitForDatabase } from "./wait-for-database.ts";
import { warnIfRowLevelSecurityOff } from "./warn-row-level-security-off.ts";
import { assertWorkerMetricsOptions } from "./worker-metrics-server.ts";

export type WorkerBootCoreOptions = Omit<RunWorkerAppOptions, "wireComponents">;

export type WorkerBootProfile = {
  /** Log prefix and requireEnv context, e.g. "runWorkerApp". */
  readonly processName: string;
  /** Resolved auth block for composeFeatures; implies includeBundled. */
  readonly authOptions?: AuthEmailPasswordOptions;
  /** One-shot process: its job queue is not drained after exit, so ctx.notify
   *  sends queued channels inline. */
  readonly deliverQueuedInline?: boolean;
  /** Set by runWorkerApp when `featureToggles` mounted the feature; bound once the database exists. */
  readonly featureToggles?: FeatureTogglesWiring;
  /** Built by the `search` boot option; joins the extraContext. */
  readonly searchAdapter?: SearchAdapter;
};

export type BootedWorkerProcess = {
  readonly kind: "booted";
  readonly db: DbConnection;
  readonly redis: Redis;
  readonly registry: Registry;
  readonly features: readonly FeatureDefinition[];
  readonly envSource: Record<string, string | undefined>;
  readonly extraContext: Record<string, unknown>;
  readonly entrypoint: WorkerEntrypoint;
  /** ctx.services.secrets as wired into the entrypoint (auto-wired when the secrets
   *  feature is mounted and a master key exists, or from `extraContext`). */
  readonly secrets?: SecretsContext;
  /** Envelope cipher for `encrypted` config keys, when a master key is wired. */
  readonly configCipher?: EnvelopeCipher;
  readonly close: () => Promise<void>;
};

export type WorkerBootResult =
  | { readonly kind: "dry-run"; readonly envSource: Record<string, string | undefined> }
  | BootedWorkerProcess;

function isSecretsContext(value: unknown): value is SecretsContext {
  if (typeof value !== "object" || value === null) return false;
  return ["get", "has", "set", "delete"].every(
    (method) => typeof propertyOf(value, method) === "function",
  );
}

export async function resolveWorkerEnvSource(
  options: Pick<WorkerBootCoreOptions, "envSource" | "kmsSlots">,
  processName: string,
): Promise<Record<string, string | undefined>> {
  const rawEnvSource = options.envSource ?? process.env;
  return options.kmsSlots
    ? await resolvePlatformKeks(rawEnvSource, {
        slots: options.kmsSlots,
        logPrefix: `[${processName}]`,
      })
    : rawEnvSource;
}

async function assertWorkerSchemaCurrent(
  db: DbConnection,
  migrationsDir: string | undefined,
  processName: string,
  bootedFeatures: readonly FeatureDefinition[],
  registry: Registry,
): Promise<void> {
  const dir = migrationsDir ?? "./kumiko/migrations";
  // biome-ignore lint/suspicious/noConsole: boot-time progress hint
  console.log(`[${processName}] checking schema drift (${dir})…`);
  try {
    await assertKumikoSchemaCurrent(db, dir, bootedFeatures);
  } catch (err) {
    if (err instanceof SchemaDriftError) {
      // biome-ignore lint/suspicious/noConsole: terminal error message
      console.error(`\n[${processName}] BOOT ABORTED — ${err.message}\n`);
    }
    throw err;
  }
  try {
    await assertNoOpenPendingRebuilds(db, registry, createFallbackLogger(processName));
  } catch (err) {
    // biome-ignore lint/suspicious/noConsole: terminal error message
    console.error(
      `\n[${processName}] BOOT ABORTED — ${err instanceof Error ? err.message : err}\n`,
    );
    throw err;
  }
}

// The broker is opened before the entrypoint; a throwing entrypoint would otherwise leak its connection.
async function createWorkerEntrypointOrCloseBroker(
  ownedBroker: { close(): Promise<void> } | undefined,
  args: Parameters<typeof createWorkerEntrypoint>[0],
): Promise<WorkerEntrypoint> {
  try {
    return createWorkerEntrypoint(args);
  } catch (error) {
    await ownedBroker?.close();
    throw error;
  }
}

export async function bootWorkerProcess(
  options: WorkerBootCoreOptions,
  envSource: Record<string, string | undefined>,
  profile: WorkerBootProfile,
): Promise<WorkerBootResult> {
  const { processName } = profile;

  // Polyfill before anything else: without it every job fails with
  // "Temporal is not defined" in a retry loop, with no boot-time signal.
  const { ensureTemporalPolyfill } = await import("@cosmicdrift/kumiko-framework/time");
  await ensureTemporalPolyfill();

  const databaseUrl = requireEnv("DATABASE_URL", envSource, processName);
  const redisUrl = requireEnv("REDIS_URL", envSource, processName);
  const redisNamespace = redisNamespaceFromEnv(envSource);
  const maintenanceWindow = maintenanceWindowFromEnv(envSource);
  const shutdownDrainTimeoutMs = readShutdownDrainTimeoutMs(envSource);
  const jwtSecretOrKeyring = loadJwtSecretOrKeyring(envSource);
  const rowLevelSecurity = options.rowLevelSecurity ?? DEFAULT_ROW_LEVEL_SECURITY_MODE;

  // MUST be composed with the same `includeBundled` as the API process.
  const includeBundled = !!options.includeBundled || profile.authOptions !== undefined;
  const features = composeFeatures(options.features, {
    includeBundled,
    ...(profile.authOptions && { authOptions: profile.authOptions }),
    ...(options.listDefaults && { listDefaults: options.listDefaults }),
    ...(options.memberRowActions && { memberRowActions: options.memberRowActions }),
  });
  const bootCrypto = resolveBootCrypto(envSource, options.masterKey);
  validateBootAndWarnTz(features, {
    ...(options.appOverrides && { configOverrides: options.appOverrides }),
    env: envSource,
    ...(bootCrypto.entityFieldCipher && { entityFieldCipher: bootCrypto.entityFieldCipher }),
    ...options.validateBootOptions,
  });
  assertWorkerMetricsOptions(options.metrics, options.observability, processName);
  assertPiiBootInvariants(features, {
    kms: options.kms,
    blindIndexKey: options.blindIndexKey,
    allowPlaintextPii: options.allowPlaintextPii,
    mode: "prod",
  });
  const registry = createRegistry(features);

  if (envSource["KUMIKO_DRY_RUN_ENV"] === "boot") {
    // biome-ignore lint/suspicious/noConsole: boot-mode output IS the deliverable
    console.log(
      `[${processName}] boot validation OK (${features.length} features, ${registry.features.size} registry entries)`,
    );
    if (options.envSource === undefined) {
      process.exit(0);
    }
    return { kind: "dry-run", envSource };
  }

  // Before the connections, so an abort leaks nothing.
  const databaseWaitDeadline =
    (options.databaseWait?.now ?? Date.now)() + WAIT_FOR_DATABASE_DEADLINE_MS;
  if (options.kms) {
    await waitForKmsHealthy(options.kms, processName, databaseWaitDeadline, options.databaseWait);
  }

  const { db, closeDb, outsideTransactionDb, closeOutsideTransactionDb } = openDatabasePools(
    databaseUrl,
    envSource,
    rowLevelSecurity,
    registry,
  );
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    keyPrefix: redisNamespace.keyPrefix,
  });

  const cacheSync = createRedisCacheSyncBus({
    redisUrl,
    clientOptions: redisClientOptionsFromEnv(envSource),
    channelPrefix: redisNamespace.channelPrefix,
    ...(redisNamespace.channelSubscribePattern !== undefined && {
      channelSubscribePattern: redisNamespace.channelSubscribePattern,
    }),
  });
  try {
    await waitForDatabase(db, {
      ...options.databaseWait,
      processName,
      deadline: databaseWaitDeadline,
    });
  } catch (err) {
    await closeDb();
    await closeOutsideTransactionDb();
    redis.disconnect();
    await cacheSync.close();
    throw err;
  }

  const resolvedEffectiveFeatures = await buildEffectiveFeaturesResolver({
    features,
    featureToggles: profile.featureToggles,
    db,
    registry,
    cacheSync,
  });

  if (options.migrations !== false) {
    try {
      await assertWorkerSchemaCurrent(db, options.migrations?.dir, processName, features, registry);
    } catch (err) {
      await closeDb();
      await closeOutsideTransactionDb();
      redis.disconnect();
      await cacheSync.close();
      throw err;
    }
  }

  try {
    await assertRowLevelSecurityBootState(db, rowLevelSecurity, knownTablesOf(features));
  } catch (err) {
    await closeDb();
    await closeOutsideTransactionDb();
    redis.disconnect();
    await cacheSync.close();
    throw err;
  }

  const idempotency = createIdempotencyGuard(redis, { ttlSeconds: 60 });
  const eventDedup = createEventDedup(redis, { ttlSeconds: 60 });

  // Same crypto wiring as the API, otherwise this process writes
  // rows the API can no longer read (different cipher, missing blind index).
  const deps: WorkerDeps = { db, redis, registry };
  const resolvedExtraContext =
    typeof options.extraContext === "function"
      ? options.extraContext(deps)
      : (options.extraContext ?? {});

  configureEntityFieldEncryption(bootCrypto.entityFieldCipher);
  configurePiiSubjectKms(options.kms);
  configureBlindIndexKey(options.blindIndexKey);
  const bootLogger = loggerFromExtraContext(resolvedExtraContext);
  warnIfRowLevelSecurityOff(rowLevelSecurity, bootLogger ?? createFallbackLogger(processName));
  const { unsubscribeLinks } = resolveUnsubscribeWiring({
    unsubscribe: options.unsubscribe,
    publicOrigin: undefined,
    mailBaseUrl: undefined,
    envSource,
    warn: (message) => (bootLogger ?? createFallbackLogger(processName)).warn(message),
  });
  const autoExtraContext = buildBootExtraContext({
    db,
    features,
    envSource,
    registry,
    hasAuth: includeBundled,
    redis,
    ...(options.appOverrides && { appOverrides: options.appOverrides }),
    crypto: bootCrypto,
    ...(options.kms && { kms: options.kms }),
    ...(profile.deliverQueuedInline === true && { deliverQueuedInline: true }),
    ...(bootLogger && { log: bootLogger }),
    ...(unsubscribeLinks && { unsubscribeLinks }),
    ...(options.deliveryMaxPerHour !== undefined && {
      deliveryMaxPerHour: options.deliveryMaxPerHour,
    }),
    ...(options.defaultLocale !== undefined && { defaultLocale: options.defaultLocale }),
  });
  const bootExtraContext: Record<string, unknown> = {
    ...autoExtraContext,
    ...searchAdapterContext(profile.searchAdapter, resolvedExtraContext, processName),
    ...resolvedExtraContext,
  };
  const extraContext: Record<string, unknown> = {
    ...addConfigAccessorFactory(bootExtraContext, registry),
    ...(options.defaultLocale !== undefined && { defaultLocale: options.defaultLocale }),
  };

  const { sseBroker, ownedRedisSseBroker } = createDefaultSseBroker(envSource);
  const jobLogger = jobRunLoggerCallbacks(registry, db, sseBroker);
  const entrypoint = await createWorkerEntrypointOrCloseBroker(ownedRedisSseBroker, {
    sseBroker,
    registry,
    rowLevelSecurity,
    context: { db, redis, registry, ...extraContext },
    jwtSecret: jwtSecretOrKeyring,
    dispatcherOptions: {
      idempotency,
      cacheSync,
      outsideTransactionDb,
      ...(resolvedEffectiveFeatures && { effectiveFeatures: resolvedEffectiveFeatures }),
    },
    eventDedup,
    ...(options.observability && { observability: options.observability }),
    redisUrl,
    redisNamespace,
    maintenanceWindow,
    ...jobLogger,
    ...(options.jobs?.queueNamePrefix !== undefined && {
      queueNamePrefix: options.jobs.queueNamePrefix,
    }),
    ...(options.jobs?.getActiveTenantIds !== undefined && {
      getActiveTenantIds: options.jobs.getActiveTenantIds,
    }),
    ...(options.eventDispatcher && { eventDispatcher: options.eventDispatcher }),
    instanceId: readEnv(INSTANCE_ID_ENV, envSource),
  });

  entrypoint.lifecycle.registerShutdownHook("workerCacheSync", async () => {
    await cacheSync.close();
  });
  if (ownedRedisSseBroker) {
    entrypoint.lifecycle.registerShutdownHook("workerRedisSseBroker", async () => {
      await ownedRedisSseBroker.close();
    });
  }

  return {
    kind: "booted",
    db,
    redis,
    registry,
    features,
    envSource,
    extraContext,
    entrypoint,
    ...(isSecretsContext(extraContext["secrets"]) && { secrets: extraContext["secrets"] }),
    ...(bootCrypto.configCipher && { configCipher: bootCrypto.configCipher }),
    close: async () => {
      await entrypoint.stop(
        shutdownDrainTimeoutMs !== undefined ? { drainTimeoutMs: shutdownDrainTimeoutMs } : {},
      );
      await closeDb();
      await closeOutsideTransactionDb();
      redis.disconnect();
    },
  };
}
