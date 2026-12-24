// The daily sweep. Bytes in storage are in the upload ledger until their file row commits; what
// never commits is removed after a day. Files no record ever took are deleted later as well:
// anonymous ones always, those of signed-in users only with pendingUploadGraceHours.

import { beforeEach, describe, expect, test } from "bun:test";
import { createManualClock, runJob } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { TENANT_HEADER_NAME } from "../../api/api-constants.ts";
import type { DbTx } from "../../db/connection.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createEntity,
  createFileField,
  defineFeature,
  defineWriteHandler,
  type SessionUser,
  type WriteResult,
} from "../../engine/index.ts";
import { getFileRefExecutor } from "../create-file-ref.ts";
import {
  createFileRefFromBytes,
  createFileRefFromUploadedBytes,
  uploadFileBytesBeforeTransaction,
} from "../create-file-ref-from-bytes.ts";
import { createFilesFeature } from "../feature.ts";
import { createTenantFileContext } from "../file-handle.ts";
import { createFileUploadLedger, withUploadLedger } from "../upload-ledger.ts";
import {
  filesStage,
  NOTHING_STORED,
  PDF_TEXT,
  pdfFile,
  storageWithOutages,
  tenantsWithJobs,
  textBytes,
} from "./files-stage.ts";

const LEDGER_GRACE_HOURS = 24;
const ANONYMOUS_GRACE_HOURS = 24;
const PENDING_GRACE_HOURS = 6;

const clock = createManualClock(Temporal.Now.instant());
let testStart = Temporal.Now.instant();

// Holds a write between two steps, so the sweep can run in exactly that window.
const closedGate = () => ({
  reached: Promise.withResolvers<void>(),
  opened: Promise.withResolvers<void>(),
});
let gate = closedGate();
async function waitAtGate(): Promise<void> {
  gate.reached.resolve();
  await gate.opened.promise;
}

beforeEach(() => {
  gate = closedGate();
  testStart = Temporal.Now.instant();
  clock.set(testStart);
});

const report = {
  fileName: "report.pdf",
  mimeType: "application/pdf",
  data: textBytes(PDF_TEXT),
};
const photoEntity = createEntity({
  name: "photo",
  table: "upload_sweep_photos",
  fields: { shot: createFileField({ anonymousUpload: true, accept: ["pdf"] }) },
});
const PHOTO_FIELD = { entityType: "photo", fieldName: "shot" };

const sweepFeature = defineFeature("sweepprobe", (r) => {
  const openToAll = { openToAll: { reason: "test fixture: every signed-in user may store bytes" } };
  r.entity(photoEntity);
  r.writeHandler({
    name: "create-photo",
    schema: z.object({ shot: z.string() }),
    access: { roles: ["anonymous", "Admin"], personalData: "public-intake" },
    handler: ({ payload, user }, ctx) =>
      createEventStoreExecutor(buildEntityTable(photoEntity), photoEntity, {
        entityName: "photo",
      }).create(payload, user, ctx.db),
  });
  r.writeHandler({
    name: "store",
    schema: z.object({ ending: z.enum(["commit", "fail", "commit-at-gate"]) }),
    access: openToAll,
    handler: async ({ payload }, ctx) => {
      const stored = await createFileRefFromBytes(ctx, report);
      if (payload.ending === "fail") throw new Error("handler failed after the bytes were stored");
      if (payload.ending === "commit-at-gate") await waitAtGate();
      return stored;
    },
  });
  // Uploads before the transaction starts; only "commit-at-gate" writes a file row in it.
  r.writeHandler(
    defineWriteHandler({
      name: "upload-first",
      schema: z.object({ ending: z.enum(["no-row", "commit-at-gate"]) }),
      access: openToAll,
      beforeTransaction: async ({ payload }, ctx) => {
        const uploaded = await uploadFileBytesBeforeTransaction(ctx, report);
        if (payload.ending === "commit-at-gate") await waitAtGate();
        return uploaded;
      },
      handler: async ({ payload, prepared }, ctx): Promise<WriteResult> =>
        payload.ending === "commit-at-gate"
          ? createFileRefFromUploadedBytes(ctx, prepared)
          : { isSuccess: true, data: {} },
    }),
  );
});

const STORE = "sweepprobe:write:store";
const UPLOAD_FIRST = "sweepprobe:write:upload-first";
const CREATE_PHOTO = "sweepprobe:write:create-photo";

const tenants = tenantsWithJobs();
const { undeletable, provider } = storageWithOutages();
const world = {
  features: [sweepFeature],
  extraContext: { clock },
  jobs: tenants.jobs,
  anonymousAccess: { tenantExists: async () => true },
};
const files = filesStage({ ...world, provider });
const withPendingSweep = filesStage({
  ...world,
  routes: { pendingUploadGraceHours: PENDING_GRACE_HOURS },
});

type Stage = typeof files;
const sweep = (stage: Stage = files) => runJob(stage.stack, "files:job:sweep-orphaned-uploads");

// One minute to each side of the deadline of everything stored since the test started.
const justBefore = (hours: number) => clock.set(testStart.add({ minutes: hours * 60 - 1 }));
const justAfter = (hours: number) => clock.set(testStart.add({ minutes: hours * 60 + 1 }));

const deletedFlags = (stage: Stage, ids: readonly string[]) =>
  Promise.all(ids.map(async (id) => (await stage.fileRow(id))?.isDeleted));

/** The tenant's one stored key, after checking that it is in the ledger and has no file row. */
async function keyWithoutRow(user: SessionUser): Promise<string> {
  const { rowIds, keys, ledgerKeys } = await files.stored(user);
  expect([rowIds, keys.length, ledgerKeys]).toEqual([[], 1, [...keys]]);
  return keys[0] ?? "";
}

describe("bytes that never got a file row", () => {
  test.each([
    ["uploaded before a transaction that writes no row", UPLOAD_FIRST, "no-row", 200],
    ["stored by a handler that then fails", STORE, "fail", 500],
  ])("%s are swept a day later", async (_name, type, ending, status) => {
    const user = tenants.userOf();
    expect((await files.stack.http.write(type, { ending }, user)).status).toBe(status);
    await keyWithoutRow(user);
    const stored = await files.stored(user);

    justBefore(LEDGER_GRACE_HOURS);
    await sweep();
    expect(await files.stored(user)).toEqual(stored);

    justAfter(LEDGER_GRACE_HOURS);
    await sweep();
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });

  test("their age is counted on the injected clock, not on the wall clock", async () => {
    const user = tenants.userOf();
    clock.set(testStart.subtract({ hours: 30 * 24 }));
    await files.stack.http.writeOk(UPLOAD_FIRST, { ending: "no-row" }, user);
    await keyWithoutRow(user);

    clock.advance({ hours: LEDGER_GRACE_HOURS + 1 });
    await sweep();

    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });

  test("a failed delete in the storage keeps the ledger entry for the next run", async () => {
    const user = tenants.userOf();
    await files.stack.http.writeOk(UPLOAD_FIRST, { ending: "no-row" }, user);
    const key = await keyWithoutRow(user);
    undeletable.add(key);

    justAfter(LEDGER_GRACE_HOURS);
    await sweep();
    expect(await files.stored(user)).toEqual({ rowIds: [], keys: [key], ledgerKeys: [key] });

    undeletable.delete(key);
    await sweep();
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });
});

describe("bytes whose file row commits", () => {
  test("leave the ledger and survive the sweep, even with a stale ledger entry", async () => {
    const user = tenants.userOf();
    const { id, storageKey } = await files.stack.http.writeOk<{ id: string; storageKey: string }>(
      STORE,
      { ending: "commit" },
      user,
    );
    const committed = { rowIds: [id], keys: [storageKey], ledgerKeys: [] };
    expect(await files.stored(user)).toEqual(committed);

    justAfter(LEDGER_GRACE_HOURS);
    await sweep();
    expect(await files.stored(user)).toEqual(committed);

    const ledger = createFileUploadLedger(files.stack.db, user.tenantId, () => testStart);
    await ledger.record(storageKey);
    expect(await files.stored(user)).toEqual({ ...committed, ledgerKeys: [storageKey] });
    await sweep();
    expect(await files.stored(user)).toEqual(committed);
  });

  test("an upload over HTTP leaves no ledger entry", async () => {
    const user = tenants.userOf();
    const { id, storageKey } = await files.uploaded(user, pdfFile());
    expect(await files.stored(user)).toEqual({ rowIds: [id], keys: [storageKey], ledgerKeys: [] });
  });

  test("a commit in flight makes the sweep wait, then skip", async () => {
    const user = tenants.userOf();
    const writing = files.stack.http.writeOk<{ id: string; storageKey: string }>(
      STORE,
      { ending: "commit-at-gate" },
      user,
    );
    await Promise.race([gate.reached.promise, writing]);

    justAfter(LEDGER_GRACE_HOURS);
    // The open transaction locks the ledger row, so the sweep cannot finish before the commit.
    const sweeping = sweep();
    try {
      await files.rowLockWait();
    } finally {
      gate.opened.resolve();
    }
    const { id, storageKey } = await writing;
    await sweeping;

    expect(await files.stored(user)).toEqual({ rowIds: [id], keys: [storageKey], ledgerKeys: [] });
  });

  test("a commit whose bytes were swept in between fails and leaves nothing", async () => {
    const user = tenants.userOf();
    const writing = files.stack.http.writeErr(UPLOAD_FIRST, { ending: "commit-at-gate" }, user);
    await Promise.race([gate.reached.promise, writing]);
    await keyWithoutRow(user);

    justAfter(LEDGER_GRACE_HOURS);
    await sweep();
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
    gate.opened.resolve();

    const refused = await writing;
    expect(refused.httpStatus).toBe(500);
    expect(refused.message).toContain("upload expired");
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });
});

describe("the upload ledger", () => {
  test("refuses a connection that is already inside a transaction", async () => {
    const { tenantId } = tenants.userOf();
    await files.stack.db.begin(async (tx: DbTx) => {
      expect(() => createFileUploadLedger(createTenantDb({ db: tx, tenantId }), tenantId)).toThrow(
        "already inside a transaction",
      );
    });
  });

  test("tracks writeUploadBytes, not a plain write to a key", async () => {
    const user = tenants.userOf();
    const tracked = `${user.tenantId}/exports/tracked.bin`;
    const context = createTenantFileContext(
      withUploadLedger(async () => files.storage, files.stack.db),
      user.tenantId,
    );
    const ledgerKeys = async () => (await files.stored(user)).ledgerKeys;

    await context.ref(`${user.tenantId}/exports/plain.bin`).write(textBytes("plain"), "text/plain");
    expect(await ledgerKeys()).toEqual([]);
    await context.writeUploadBytes(tracked, textBytes("tracked"), "text/plain");
    expect(await ledgerKeys()).toEqual([tracked]);
    await context.forgetUploadBytes(tracked);
    expect(await ledgerKeys()).toEqual([]);
  });
});

describe("files no record took", () => {
  /** A user and the headers with which a visitor uploads into the same tenant. */
  function tenantWithVisitor() {
    const user = tenants.userOf();
    return { user, visitor: { [TENANT_HEADER_NAME]: user.tenantId } };
  }

  test("only the anonymous ones are deleted after a day", async () => {
    const { user, visitor } = tenantWithVisitor();
    const unbound = await files.uploadedAnonymously(pdfFile(), PHOTO_FIELD, visitor);
    const bound = await files.uploadedAnonymously(pdfFile(), PHOTO_FIELD, visitor);
    const signedIn = await files.upload(user, pdfFile(), PHOTO_FIELD);
    const ids = [unbound.id, bound.id, signedIn];
    const saved = await files.stack.http.raw(
      "POST",
      "/api/write",
      { type: CREATE_PHOTO, payload: { shot: bound.handle } },
      visitor,
    );
    expect(saved.status).toBe(200);

    justBefore(ANONYMOUS_GRACE_HOURS);
    await sweep();
    expect(await deletedFlags(files, ids)).toStrictEqual([false, false, false]);

    justAfter(ANONYMOUS_GRACE_HOURS);
    await sweep();
    expect(await deletedFlags(files, ids)).toStrictEqual([true, false, false]);

    clock.set(testStart.add({ hours: 30 * 24 }));
    await sweep();
    expect(await deletedFlags(files, ids)).toStrictEqual([true, false, false]);
    // A deleted row keeps its bytes until the soft-delete cleanup.
    expect((await files.stored(user)).keys).toHaveLength(3);
  });

  test("with pendingUploadGraceHours also those a signed-in user meant for a field", async () => {
    const user = tenants.userOf();
    const pending = await withPendingSweep.upload(user, pdfFile(), PHOTO_FIELD);
    const bound = await withPendingSweep.upload(user, pdfFile(), PHOTO_FIELD);
    const withoutField = await withPendingSweep.upload(user, pdfFile());
    const ids = [pending, bound, withoutField];
    await withPendingSweep.stack.http.writeOk(CREATE_PHOTO, { shot: bound }, user);

    justBefore(PENDING_GRACE_HOURS);
    await sweep(withPendingSweep);
    expect(await deletedFlags(withPendingSweep, ids)).toStrictEqual([false, false, false]);

    justAfter(PENDING_GRACE_HOURS);
    await sweep(withPendingSweep);
    expect(await deletedFlags(withPendingSweep, ids)).toStrictEqual([true, false, false]);
    expect((await withPendingSweep.stored(user)).keys).toHaveLength(3);
  });

  test("one that a record took after the sweep read it is not deleted", async () => {
    const user = tenants.userOf();
    const id = await files.upload(user, pdfFile(), PHOTO_FIELD);
    await files.stack.http.writeOk(CREATE_PHOTO, { shot: id }, user);

    const result = await getFileRefExecutor().delete(
      { id },
      user,
      createTenantDb({ db: files.stack.db, tenantId: user.tenantId }),
      { expect: { entityId: null, isDeleted: false } },
    );

    expect(result.isSuccess).toBe(false);
    expect(await deletedFlags(files, [id])).toStrictEqual([false]);
  });
});

test.each(["uploadSweepGraceHours", "anonymousUploadGraceHours"])(
  "%s takes whole hours from 1",
  (option) => {
    expect(() => createFilesFeature({ [option]: 1 })).not.toThrow();
    expect(() => createFilesFeature({ [option]: 0 })).toThrow(option);
    expect(() => createFilesFeature({ [option]: 1.5 })).toThrow(option);
  },
);
