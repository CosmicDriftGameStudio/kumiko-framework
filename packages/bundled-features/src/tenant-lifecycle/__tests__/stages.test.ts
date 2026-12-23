import { describe, expect, test } from "bun:test";
import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import {
  createRegistry,
  defineFeature,
  EXT_STORAGE_PROVIDER,
  EXT_TENANT_DATA,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { AccessDeniedError } from "@cosmicdrift/kumiko-framework/errors";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { DESTRUCTION_STAGES, isDestructionPipelineComplete, pickNextStage } from "../stages.ts";

// Minimal declaring feature: real tenant-lifecycle feature drags in "tenant" +
// "compliance-profiles" requires, unrelated to what these guard tests exercise.
function declares(extensionName: string) {
  return defineFeature(`declares-${extensionName}`, (r) => {
    r.extendsRegistrar(extensionName, {});
  });
}

const fakeDb = {} as DbRunner; // @cast-boundary test fixture — invalid-options guard throws before ctx.db is ever touched
const fixedNow = getTemporal().Instant.from("2030-01-01T00:00:00Z");
const fakeTenantId = "00000000-0000-4000-8000-00000000000c" as TenantId;

function stageNamed(name: string) {
  const stage = DESTRUCTION_STAGES.find((s) => s.name === name);
  if (!stage) throw new Error(`stage "${name}" not found in DESTRUCTION_STAGES`);
  return stage;
}

type StageContext = Parameters<ReturnType<typeof stageNamed>["run"]>[0];

function runStage(
  stage: string,
  extensionName: string,
  features: readonly ReturnType<typeof defineFeature>[],
  extra: Partial<StageContext> = {},
) {
  return stageNamed(stage).run({
    db: fakeDb,
    registry: createRegistry([declares(extensionName), ...features]),
    tenantId: fakeTenantId,
    deadlineAt: Number.POSITIVE_INFINITY,
    now: fixedNow,
    ...extra,
  });
}

function storageProvider(name: string, entity: string, progress: { pending?: boolean }) {
  return defineFeature(name, (r) => {
    r.applyExtension({
      name: EXT_STORAGE_PROVIDER,
      entity,
      destroyTenant: async () => ({ done: false, processed: 0, ...progress }),
    });
  });
}

const pendingProvider = storageProvider("pending-storage-provider", "pending-entity", {
  pending: true,
});

describe("tenant-lifecycle stages", () => {
  test("app-data stage fails loud when a tenantData registration has no destroy function", async () => {
    const broken = defineFeature("broken-tenant-data", (r) => {
      r.applyExtension({
        name: EXT_TENANT_DATA,
        entity: "bad-entity", // @ts-expect-error destroy must be a function — proves the guard rejects a non-function value instead of silently skipping it
        destroy: "x",
      });
    });
    await expect(runStage("app-data", EXT_TENANT_DATA, [broken])).rejects.toThrow(
      `${EXT_TENANT_DATA} registration for "bad-entity" has no destroy function`,
    );
  });

  test("files stage fails loud when a storageProvider registration has no destroyTenant function", async () => {
    const broken = defineFeature("broken-storage-provider", (r) => {
      // @ts-expect-error destroyTenant is required — proves the guard rejects an empty options bag instead of silently skipping it
      r.applyExtension({ name: EXT_STORAGE_PROVIDER, entity: "bad-entity" });
    });
    await expect(runStage("files", EXT_STORAGE_PROVIDER, [broken])).rejects.toThrow(
      `${EXT_STORAGE_PROVIDER} registration for "bad-entity" has no destroy function`,
    );
  });

  test("app-data stage denies unsafeRaw for a destroy hook without a declared escapeHatch", async () => {
    const undeclared = defineFeature("undeclared-escape-hatch", (r) => {
      r.applyExtension({
        name: EXT_TENANT_DATA,
        entity: "leaky-entity",
        destroy: async (hookCtx) => {
          hookCtx.db.unsafeRawAllTenants();
        },
      });
    });
    await expect(runStage("app-data", EXT_TENANT_DATA, [undeclared])).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });

  test("app-data stage audits a declared escapeHatch attributed to the destruction actor", async () => {
    const reason = "declared on the registration, wipes a cross-tenant table";
    const declared = defineFeature("declared-escape-hatch", (r) => {
      r.applyExtension({
        name: EXT_TENANT_DATA,
        entity: "wiping-entity",
        destroy: async (hookCtx) => {
          hookCtx.db.unsafeRawAllTenants();
        },
        escapeHatch: { reason },
      });
    });
    const events: { handler: string; actor: string; reason: string }[] = [];
    await runStage("app-data", EXT_TENANT_DATA, [declared], {
      actor: "operator-user-id",
      escapeHatchAuditSink: async (event) => {
        events.push({ handler: event.handler, actor: event.actor, reason: event.reason });
      },
    });
    expect(events).toEqual([
      { handler: `${EXT_TENANT_DATA}:wiping-entity`, actor: "operator-user-id", reason },
    ]);
  });

  test.each([
    [
      "reports a stuck hook as no progress even when another hook is pending",
      [pendingProvider, storageProvider("stuck-storage-provider", "stuck-entity", {})],
      false,
    ],
    ["stays pending when the only unfinished hook is pending", [pendingProvider], true],
  ])("files stage %s", async (_name, providers, pending) => {
    const outcome = await runStage("files", EXT_STORAGE_PROVIDER, providers);
    expect(outcome).toEqual({ done: false, processed: 0, pending });
  });

  test("pickNextStage halts when any stage was abandoned", () => {
    const completed = new Set(["external-resources", "search-indices"]);
    const abandoned = new Set(["app-data"]);
    expect(pickNextStage(completed, abandoned)).toBeNull();
  });

  test("pickNextStage returns first incomplete stage when healthy", () => {
    const completed = new Set(["external-resources"]);
    expect(pickNextStage(completed, new Set())?.name).toBe("search-indices");
  });

  test("isDestructionPipelineComplete requires every stage", () => {
    const partial = new Set(DESTRUCTION_STAGES.slice(0, 3).map((s) => s.name));
    expect(isDestructionPipelineComplete(partial)).toBe(false);
    const all = new Set(DESTRUCTION_STAGES.map((s) => s.name));
    expect(isDestructionPipelineComplete(all)).toBe(true);
  });
});
