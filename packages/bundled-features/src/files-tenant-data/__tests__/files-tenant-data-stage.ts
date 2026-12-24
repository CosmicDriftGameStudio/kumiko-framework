import { beforeEach, expect } from "bun:test";
import {
  bridgeStub,
  type JobContext,
  type StorageProviderHookCtx,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  buildStorageKey,
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { destructionSuite, farFuture } from "../../tenant-lifecycle/__tests__/destruction-suite.ts";
import { runTenantDestructionSweep, seedDestroyingTenant } from "../../tenant-lifecycle/testing.ts";
import { createFilesTenantDataFeature } from "../index.ts";

export type ProviderResolver = NonNullable<StorageProviderHookCtx["fileProviderResolver"]>;

export const SWEEP_JOB = "files-tenant-data:job:sweep-orphaned-derivatives";

/** The key of an uploaded picture; each `upload` of a tenant has its own stem. */
export const keyOf = (tenantId: TenantId, upload = "u1") =>
  buildStorageKey(tenantId, "fileRef", 1, "attachment", "photo.jpg", upload);
export const derivativeOf = (original: string, variant = "thumb-0123456789abcdef") =>
  original.replace(/\.jpg$/, `.${variant}.jpg`);

/** Tenants with files in one storage, both emptied before each test. */
export function filesTenantDataSuite() {
  const storage = createInMemoryFileProvider();
  const suite = destructionSuite({
    features: [createFilesFeature(), createFilesTenantDataFeature()],
    files: { storageProvider: storage },
  });
  const { stack } = suite;
  beforeEach(() => storage.clear());
  const inStorage: ProviderResolver = async () => storage;

  return {
    ...suite,
    storage,
    inStorage,

    async store(...keys: readonly string[]): Promise<void> {
      for (const key of keys) await storage.write(key, new Uint8Array([1]));
    },
    async storedKeys(...prefixes: readonly string[]): Promise<string[]> {
      return (await Promise.all(prefixes.map((prefix) => storage.list(prefix)))).flat().sort();
    },
    seedFileRef: (tenantId: TenantId, storageKey: string) =>
      suite.seedRow(fileRefsTable, tenantId, {
        storageKey,
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
        size: 10,
      }),
    fileRefsOf: (tenantId: TenantId) => suite.rowsOf(fileRefsTable, { tenantId }),

    /** Destroys the tenant to the end; without a resolver no storage is wired. */
    async destroyWithFiles(
      tenantId: TenantId,
      fileProviderResolver?: ProviderResolver,
    ): Promise<void> {
      await seedDestroyingTenant(stack, tenantId);
      const { db, registry } = stack;
      for (let run = 0; run < 20 && (await suite.statusOf(tenantId)) === "destroying"; run++) {
        await runTenantDestructionSweep({ db, registry, now: farFuture(), fileProviderResolver });
      }
      expect(await suite.statusOf(tenantId)).toBe("destroyed");
    },

    /** Runs the registered sweep job and answers with the info lines it logged. */
    async sweepOrphans(
      payload: Record<string, unknown> = {},
      resolver: ProviderResolver | "no storage" = inStorage,
    ): Promise<string[]> {
      const infoLines: string[] = [];
      const log: JobContext["obs"]["log"] = {
        info: (message: string) => infoLines.push(message),
        warn() {},
        error() {},
        debug() {},
        child: () => log,
      };
      const job = stack.registry.getJob(SWEEP_JOB);
      if (!job) throw new Error(`${SWEEP_JOB} is not registered`);
      const systemUser = TestUsers.admin;
      const services = resolver === "no storage" ? {} : { _fileProviderResolver: resolver };
      await job.handler(payload, {
        db: createTenantDb({
          db: stack.db,
          tenantId: systemUser.tenantId,
          mode: "tenant",
          grants: { unsafeRaw: job.escapeHatch },
        }),
        registry: stack.registry,
        systemUser,
        triggeredBy: null,
        attempt: 1,
        finalAttempt: true,
        defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
        canDefer: false,
        ...bridgeStub({ log, services }),
      });
      return infoLines;
    },
  };
}
