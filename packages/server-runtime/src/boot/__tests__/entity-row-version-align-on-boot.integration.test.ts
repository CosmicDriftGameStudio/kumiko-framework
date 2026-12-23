// Rows that received domain events before domain events moved `row.version` live keep the version of
// their last lifecycle event. The prod shape is built with the event-store `append`, which bypasses
// the projection pipeline exactly like the old live path did.

import { describe, expect, test } from "bun:test";
import {
  alignLiveRowVersionsWithStreams,
  buildEntityTable,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  alignEntityRowVersionsOnBoot,
  startEntityRowRepairsOnBoot,
} from "../entity-row-version-align-on-boot.ts";

const { admin, otherTenant } = TestUsers;
const access = { roles: ["Admin"] };
const parcelEntity = createEntity({
  name: "aligned-parcel",
  table: "read_aligned_parcels",
  fields: {
    label: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const parcelTable = buildEntityTable(parcelEntity);
const parcelFeature = defineFeature("parcels", (r) => {
  r.crud(parcelEntity, { write: { access }, read: { access } });
  r.defineEvent("scanned", z.object({ hub: z.string() }), { piiFields: "none" });
});

const stack = setupTestStackForSuite(() => ({ features: [parcelFeature], systemHooks: [] }));
emptyStackBeforeEachTest(stack);

const align = (options?: Parameters<typeof alignEntityRowVersionsOnBoot>[2]) =>
  alignEntityRowVersionsOnBoot(stack.db, stack.registry, options);
const alignedOnly = (alignedRows: number) => ({
  alignedRows,
  failedTables: [],
  lockTimeoutTables: [],
  aborted: false,
});

async function storedVersion(id: string) {
  return (await selectMany<{ version: number }>(stack.db, parcelTable, { id }))[0]?.version;
}

/** Saves the parcel the way a client does: with the version its detail page showed. */
async function editWithDetailVersion(id: string) {
  const { version } = await stack.http.queryOk<{ version: number }>(
    "parcels:query:aligned-parcel:detail",
    { id },
    admin,
  );
  const payload = { id, version, changes: { label: "Parcel B" } };
  return stack.http.write("parcels:write:aligned-parcel:update", payload, admin);
}

async function parcelWithScansAt(expectedVersions: number[], tenantId = admin.tenantId) {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "parcels:write:aligned-parcel:create",
    { label: "Parcel A" },
    admin,
  );
  for (const expectedVersion of expectedVersions) {
    await append(stack.db, {
      aggregateId: id,
      aggregateType: "aligned-parcel",
      tenantId,
      expectedVersion,
      type: "parcels:event:scanned",
      payload: { hub: "Leipzig" },
      metadata: { userId: admin.id },
    });
  }
  expect(await storedVersion(id)).toBe(1);
  return id;
}

/** One lifecycle event and two domain events written by the old live path. */
const parcelBehindItsStream = () => parcelWithScansAt([1, 2]);

describe("entity row version alignment on boot", () => {
  test("a row behind its stream becomes editable, a second run changes nothing", async () => {
    const id = await parcelBehindItsStream();
    expect((await editWithDetailVersion(id)).status).toBe(409);

    expect(await align()).toEqual(alignedOnly(1));
    expect(await storedVersion(id)).toBe(3);
    expect(await align()).toEqual(alignedOnly(0));
    expect(await storedVersion(id)).toBe(3);

    expect((await editWithDetailVersion(id)).status).toBe(200);
    expect(await storedVersion(id)).toBe(4);
  });

  test("a table larger than one batch is aligned across all batches", async () => {
    const ids: string[] = [];
    for (let count = 0; count < 5; count++) ids.push(await parcelBehindItsStream());

    expect(await align({ batchSize: 2 })).toEqual(alignedOnly(5));
    for (const id of ids) expect(await storedVersion(id)).toBe(3);
  });

  test("an aborted run stops before the table and the next run aligns the rows", async () => {
    const id = await parcelBehindItsStream();
    const signal = AbortSignal.abort();

    expect(await align({ signal })).toMatchObject({ alignedRows: 0, aborted: true });
    const { tableName } = parcelTable;
    const options = { signal, batchSize: 1 };
    expect(
      await alignLiveRowVersionsWithStreams(
        stack.db,
        tableName,
        ["aligned-parcel"],
        false,
        options,
      ),
    ).toEqual({ alignedRows: 0, stoppedBy: "aborted" });
    expect(await storedVersion(id)).toBe(1);

    expect(await align()).toEqual(alignedOnly(1));
    expect(await storedVersion(id)).toBe(3);
  });

  test("another tenant's stream with the same aggregate id leaves the row alone", async () => {
    const id = await parcelWithScansAt([0, 1, 2], otherTenant.tenantId);
    expect(await align()).toEqual(alignedOnly(0));
    expect(await storedVersion(id)).toBe(1);
  });
});

test.each([
  ["repairs a row a previous-release pod wrote meanwhile", async () => {}, true, 3],
  ["is cancelled by a shutdown", (shutdown: () => Promise<void>) => shutdown(), false, 1],
])("the follow-up run %s", async (_case, beforeDelayRunsOut, followUpRan, version) => {
  const hooks: (() => Promise<void>)[] = [];
  const shutdown = async () => {
    for (const hook of hooks) await hook();
  };
  const { firstRun, settled } = startEntityRowRepairsOnBoot({
    db: stack.db,
    registry: stack.registry,
    lifecycle: { registerShutdownHook: (_name, hook) => void hooks.push(hook) },
    followUpDelayMs: 500,
  });
  await firstRun;
  const id = await parcelBehindItsStream();
  await beforeDelayRunsOut(shutdown);

  expect(await settled).toEqual({ followUpRan });
  expect(await storedVersion(id)).toBe(version);
  await shutdown();
});
