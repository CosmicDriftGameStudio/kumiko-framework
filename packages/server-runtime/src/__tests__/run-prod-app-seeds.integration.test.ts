// What a prod seed can rely on: how often it runs, a dispatcher and a file context equal to the
// ones behind the HTTP API, and seed migrations from a directory. Real Postgres + Redis.

import { afterEach, describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  configValuesTable,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { globalFeatureStateTable } from "@cosmicdrift/kumiko-bundled-features/feature-toggles";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createFileProviderInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/file-provider-inmemory";
import {
  buildEntityTable,
  deleteMany,
  insertOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createSystemUser,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { esOperationsTable } from "@cosmicdrift/kumiko-framework/es-ops";
import { getStreamVersion } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createFileRefFromBytes,
  createFilesFeature,
  fileRefsTable,
  fileUploadLedgerTable,
} from "@cosmicdrift/kumiko-framework/files";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import type {
  ProdAppHandle,
  ProdSeedDeps,
  ProdSeedEntry,
  RunProdAppOptions,
} from "../run-prod-app.ts";
import { bootSuite, call, get, TENANT_ID, tokenOf, widgetEntity } from "./boot-stage.ts";

const REFUSED_TITLE = "refused by hook";

const manualEntity = createEntity({
  name: "manual",
  table: "seed_probe_manuals",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    cover: createFileField({ accept: ["png"], personal: false, reason: "is_business_data" }),
  },
});

const pdf = {
  mimeType: "application/pdf",
  data: new TextEncoder().encode("%PDF-1.4 seeded"),
} as const;

const probeFeature = defineFeature("seed-probe", (r) => {
  r.toggleable({ default: true });
  r.entity(manualEntity);
  r.writeHandler(
    defineEntityCreateHandler("manual", manualEntity, { access: { roles: ["SystemAdmin"] } }),
  );
  const read = { access: { roles: ["User"] } };
  r.queryHandler(defineEntityListHandler("manual", manualEntity, read));
  r.queryHandler(defineEntityDetailHandler("manual", manualEntity, read));
  r.hook({
    type: "preSave",
    target: "manual:create",
    handler: async (changes) => {
      if (changes["title"] === REFUSED_TITLE) throw new Error("preSave hook refused the manual");
      return changes;
    },
  });
  r.writeHandler({
    name: "ping",
    schema: z.object({}),
    access: { roles: ["SystemAdmin", "User"] },
    rateLimit: { per: "user", limit: 1, windowSeconds: 3600 },
    handler: async () => ({ isSuccess: true as const, data: { pong: true } }),
  });
  r.writeHandler({
    name: "explode",
    schema: z.object({}),
    access: { roles: ["SystemAdmin"] },
    handler: () => {
      throw new Error("handler blew up on purpose");
    },
  });
  r.writeHandler({
    name: "store",
    schema: z.object({}),
    access: { roles: ["SystemAdmin"] },
    handler: (_event, ctx) => createFileRefFromBytes(ctx, { fileName: "seeded.pdf", ...pdf }),
  });
});

const suite = bootSuite({
  entities: [widgetEntity, manualEntity],
  tables: { configValuesTable, fileRefsTable, fileUploadLedgerTable, globalFeatureStateTable },
  prepare: async (db) => {
    await insertOne(db, globalFeatureStateTable, { featureName: "seed-probe", enabled: false });
  },
});

// An explicit env: two boots at once must not take turns on process.env.
const bootSeeds = (seeds: readonly ProdSeedEntry[], options: Partial<RunProdAppOptions> = {}) =>
  suite.bootProd({ env: {}, seeds, ...options });

const system = createSystemUser(TENANT_ID, ["SystemAdmin"]);

describe("how often a seed runs", () => {
  /** A keyed seed that answers with `outcomes` in turn; an Error is thrown. */
  function keyedSeed(key: string, ...outcomes: ("done" | "retry" | Error)[]) {
    const seed = {
      calls: 0,
      entry: {
        key,
        run: async () => {
          const outcome = outcomes[seed.calls++] ?? "done";
          await Bun.sleep(50);
          if (outcome instanceof Error) throw outcome;
          return outcome;
        },
      },
    };
    return seed;
  }

  describe("keyed", () => {
    const marked = { operationType: "boot-seed" };
    const markers = async () =>
      (await selectMany<{ id: string }>(suite.db, esOperationsTable, marked)).map((row) => row.id);

    afterEach(() => deleteMany(suite.db, esOperationsTable, marked));

    test("once it reported done, it is not called again", async () => {
      const seed = keyedSeed("backfill-once", "done");

      await suite.stopNow(await bootSeeds([seed.entry]));
      expect(seed.calls).toBe(1);
      expect(await markers()).toEqual(["boot-seed:backfill-once"]);

      await bootSeeds([seed.entry]);
      expect(seed.calls).toBe(1);
    });

    test("retry leaves no marker and runs again on the next boot", async () => {
      const seed = keyedSeed("needs-retry", "retry", "done");

      await suite.stopNow(await bootSeeds([seed.entry]));
      expect(seed.calls).toBe(1);
      expect(await markers()).toEqual([]);

      await bootSeeds([seed.entry]);
      expect(seed.calls).toBe(2);
      expect(await markers()).toEqual(["boot-seed:needs-retry"]);
    });

    test("a throw fails the boot, leaves no marker and runs again on the next boot", async () => {
      const seed = keyedSeed("throws-once", new Error("seed exploded"), "done");

      await expect(bootSeeds([seed.entry])).rejects.toThrow(/seed exploded/);
      expect(await markers()).toEqual([]);

      await bootSeeds([seed.entry]);
      expect(seed.calls).toBe(2);
      expect(await markers()).toEqual(["boot-seed:throws-once"]);
    });

    test("two parallel boots run it once", async () => {
      const seed = keyedSeed("parallel-once", "done");

      await Promise.all([bootSeeds([seed.entry]), bootSeeds([seed.entry])]);

      expect(seed.calls).toBe(1);
      expect(await markers()).toEqual(["boot-seed:parallel-once"]);
    });
  });

  test("a duplicate key fails the boot before any seed runs", async () => {
    const seed = keyedSeed("same");

    await expect(bootSeeds([seed.entry, seed.entry])).rejects.toThrow(
      /key "same" is used by more than one seed/,
    );
    expect(seed.calls).toBe(0);
  });

  test("a plain function runs on every boot and has to check for its own rows", async () => {
    const widgets = buildEntityTable(widgetEntity);
    const existing: number[] = [];
    const seed = async ({ db }: ProdSeedDeps) => {
      existing.push((await selectMany(db, widgets, {})).length);
      if (existing.at(-1) === 0) {
        await seedRowViaEventStore(db, widgets, { tenantId: TENANT_ID, name: "seeded" });
      }
    };

    await suite.stopNow(await bootSeeds([seed]));
    await bootSeeds([seed]);

    expect(existing).toEqual([0, 1]);
    expect(await selectMany(suite.db, widgets, {})).toMatchObject([{ name: "seeded" }]);
  });
});

const probeBoot = (seed: (deps: ProdSeedDeps) => Promise<void>, options = {}) =>
  suite.bootProd({
    features: [
      createConfigFeature(),
      createFileFoundationFeature(),
      createFileProviderInMemoryFeature(),
      createFilesFeature(),
      probeFeature,
    ],
    env: { FILE_STORAGE_PROVIDER: "inmemory" },
    allowPlaintextPii: "test: seeds, not PII crypto",
    extraContext: {
      configResolver: createConfigResolver({
        appOverrides: new Map([["file-foundation:config:provider", "inmemory"]]),
      }),
    },
    seeds: [seed],
    ...options,
  });

const writtenId = z.object({ isSuccess: z.literal(true), data: z.object({ id: z.string() }) });

describe("the dispatcher of a seed", () => {
  test("writes through the pipeline; the seed also gets the boot registry", async () => {
    const seeded: { knowsFeature: boolean; id: string }[] = [];
    const app = await probeBoot(async ({ registry, dispatcher }) => {
      const written = await dispatcher.write(
        "seed-probe:write:manual:create",
        { title: "seeded-note" },
        system,
      );
      seeded.push({
        knowsFeature: registry.features.has("seed-probe"),
        id: writtenId.parse(written).data.id,
      });
    });

    expect(seeded).toEqual([{ knowsFeature: true, id: expect.any(String) }]);
    const listed = await call(app, "query", "seed-probe:query:manual:list");
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).toContain("seeded-note");
    expect(await getStreamVersion(suite.db, seeded[0]?.id ?? "", TENANT_ID)).toBeGreaterThan(0);
  });

  test("ignores a handler's rate limit; a request does not", async () => {
    const seedResults: boolean[] = [];
    const app = await probeBoot(async ({ dispatcher }) => {
      for (let i = 0; i < 3; i++) {
        seedResults.push((await dispatcher.write("seed-probe:write:ping", {}, system)).isSuccess);
      }
    });
    expect(seedResults).toEqual([true, true, true]);

    const caller = { id: `rate-limited-${crypto.randomUUID()}` };
    const ping = () => call(app, "write", "seed-probe:write:ping", {}, caller);
    expect((await ping()).status).toBe(200);
    expect((await ping()).status).toBe(429);
  });

  test("hands a throwing handler's qualified name and cause to the seed", async () => {
    const results: unknown[] = [];
    await probeBoot(async ({ dispatcher }) => {
      results.push(await dispatcher.write("seed-probe:write:explode", {}, system));
    });

    expect(results).toMatchObject([
      { isSuccess: false, error: { message: expect.stringContaining("seed-probe:write:explode") } },
    ]);
    expect(JSON.stringify(results)).toContain("handler blew up on purpose");
  });

  test("honours the operator's global toggles like the HTTP dispatcher", async () => {
    const results: unknown[] = [];
    await probeBoot(
      async ({ dispatcher }) => {
        results.push(await dispatcher.write("seed-probe:write:store", {}, system));
      },
      { featureToggles: true },
    );

    expect(results).toMatchObject([{ isSuccess: false, error: { code: "feature_disabled" } }]);
  });
});

describe("files from a seed", () => {
  const storedFiles = () => selectMany(suite.db, fileRefsTable, { tenantId: TENANT_ID });

  test.each<[string, string, (deps: ProdSeedDeps) => Promise<unknown>]>([
    [
      "a handler that uses createFileRefFromBytes",
      "seeded.pdf",
      ({ dispatcher }) => dispatcher.write("seed-probe:write:store", {}, system),
    ],
    [
      "deps.createFileRef",
      "direct.pdf",
      ({ createFileRef }) => createFileRef(TENANT_ID, { fileName: "direct.pdf", ...pdf }),
    ],
  ])("are stored through %s", async (_name, fileName, store) => {
    const results: unknown[] = [];
    await probeBoot(async (deps) => {
      results.push(await store(deps));
    });

    expect(results).toMatchObject([{ isSuccess: true, data: { fileName } }]);
    expect((await storedFiles()).map((row) => row.fileName)).toContain(fileName);
  });

  const uploadCover = async ({ createFileRef }: ProdSeedDeps): Promise<string> => {
    const upload = await createFileRef(TENANT_ID, {
      fileName: "cover.png",
      mimeType: "image/png",
      data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(10).fill(0)]),
      attachTo: { entityType: "manual", fieldName: "cover" },
    });
    return writtenId.parse(upload).data.id;
  };

  // An unbound pending file keeps entity_id null, and only its uploader can read it.
  async function expectBoundAndReadable(app: ProdAppHandle, fileId: string, title: string) {
    const manuals = await selectMany(suite.db, buildEntityTable(manualEntity), { title });
    expect(manuals).toHaveLength(1);
    const file = (await storedFiles()).find((row) => row.id === fileId);
    expect(file?.entityId).toBe(String(manuals[0]?.["id"]));

    const member = { id: "00000000-0000-4000-8000-0000000000aa" };
    const headers = { Authorization: `Bearer ${await tokenOf(app, member)}` };
    expect((await get(app, `/api/files/${fileId}`, { headers })).status).toBe(200);
  }

  test("a pending file is bound to the record the seed writes, members read it", async () => {
    let fileId = "";
    const app = await probeBoot(async (deps) => {
      fileId = await uploadCover(deps);
      const manual = { title: "Pump manual", cover: fileId };
      const written = await deps.dispatcher.write("seed-probe:write:manual:create", manual, system);
      writtenId.parse(written);
    });

    await expectBoundAndReadable(app, fileId, "Pump manual");
  });

  // Custom seeds run before the seed migrations, so the seed can write the migration that
  // references its upload.
  async function bootWithSeedMigration(migrationId: string, title: string) {
    const seedsDir = await suite.tempDir();
    let fileId = "";
    const app = await probeBoot(
      async (deps) => {
        fileId = await uploadCover(deps);
        await writeFile(
          join(seedsDir, `${migrationId}.ts`),
          `export default {
            description: "writes a manual that references the uploaded cover",
            run: (ctx) => ctx.systemWriteAs(
              "seed-probe:write:manual:create",
              ${JSON.stringify({ title, cover: fileId })},
              "${TENANT_ID}",
              ["SystemAdmin"],
            ),
          };`,
        );
      },
      { seedsDir },
    );
    return { app, fileId };
  }

  test("a pending file of a seed migration is bound, members read it", async () => {
    const { app, fileId } = await bootWithSeedMigration("2026-11-02-bind-cover", "Seed manual");

    await expectBoundAndReadable(app, fileId, "Seed manual");
  });

  test("a preSave hook that throws in a seed migration aborts the boot", async () => {
    await expect(
      bootWithSeedMigration("2026-11-02-refused-by-hook", REFUSED_TITLE),
    ).rejects.toThrow(/presave_hook_failed/);
  });
});
