// Export, forget and retention of helpdesk data and its files. The system tenant has no tenant row,
// so the perTenant fan-out never reaches it on its own: the cron tests run the real maintenance
// jobs through the job runner and the default active-tenant source, the way production does.
import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { type SessionUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  createTenantFileContext,
  fileUploadLedgerTable,
  withUploadLedger,
} from "@cosmicdrift/kumiko-framework/files";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createManualClock } from "@cosmicdrift/kumiko-testing/helpers";
import { runRetentionCleanup } from "../../data-retention/run-retention-cleanup.ts";
import { fileContextFromResolver } from "../../file-foundation/index.ts";
import { listKeys } from "../../file-provider-inmemory/feature.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { seedUser } from "../../user/seeding.ts";
import { HelpdeskScreens } from "../web/constants.ts";
import { encryptPersonalData, helpdeskStage, PDF_BYTES } from "./helpdesk-test-stack.ts";

const MESSAGE = "How do I export my data?";
const DAY_HOURS = 24;
const NO_FILES = { refs: 0, keys: 0 };

const clockStart = getTemporal().Now.instant();
const clock = createManualClock(clockStart);
const app = helpdeskStage({}, { clock, jobConsumer: true });
let reporter: SessionUser;

beforeEach(async () => {
  clock.set(clockStart);
  reporter = await app.seedReporter("gone@example.com");
});

async function reportWithFile(): Promise<{ id: string; fileId: string | undefined }> {
  const uploadId = await app.upload(reporter, HelpdeskScreens.report, "log.pdf");
  const id = await app.report(reporter, { fileIds: [uploadId] });
  const [fileId] = (await app.requestDetail(id)).fileIds;
  expect((await app.fileRequest(app.admin, `/${fileId}`)).status).toBe(200);
  return { id, fileId };
}

async function replyWithFile(requestId: string, screen: string): Promise<void> {
  const uploadId = await app.upload(app.admin, screen, "answer.pdf");
  await app.reply(requestId, "See attached.", { fileIds: [uploadId] });
}

describe.each([
  ["without KMS", () => {}],
  ["with KMS and blind index", encryptPersonalData],
])("anonymous requests are matched by verified email %s", (_mode, arrangeKeys) => {
  async function submitThenSignUp(emailVerified: boolean): Promise<string> {
    arrangeKeys();
    const email = "anon.reporter@example.com";
    await app.submitted({ email });
    const person = { email, displayName: "Anon Reporter", emailVerified };
    return (await seedUser(app.stack.db, person)).id;
  }

  test("export and forget find the request", async () => {
    const userId = await submitThenSignUp(true);
    expect(JSON.stringify(await app.exportedRows(userId))).toContain(MESSAGE);
    await app.forgetUser(userId);
    expect(await app.requests()).toEqual([]);
  });

  test("an unverified email matches nothing", async () => {
    const userId = await submitThenSignUp(false);
    expect(await app.exportedRows(userId)).toEqual([]);
    await app.forgetUser(userId);
    expect(await app.requests()).toHaveLength(1);
  });
});

describe("requests of a signed-in user", () => {
  test("the export lists them with replies; forget erases requests and replies", async () => {
    await app.reply(await app.report(reporter), "Very little.");
    const exported = await app.exportedRows(reporter.id);
    expect(exported).toHaveLength(1);
    expect(JSON.stringify(exported[0])).toContain("Very little.");

    await app.forgetUser(reporter.id);
    expect(await app.requests()).toEqual([]);
    expect(await app.replies()).toEqual([]);
  });

  test("with KMS active the stored request carries no plaintext message or address", async () => {
    encryptPersonalData();
    await app.submitted({ email: "kms@example.com" });
    const stored = JSON.stringify(await app.requests());
    expect(stored).not.toContain(MESSAGE);
    expect(stored).not.toContain("kms@example.com");
  });

  test("forgetting the user erases the notes on their request", async () => {
    encryptPersonalData();
    const user = await app.seedReporter("noted@example.com");
    const operator = { ...app.admin, roles: ["SystemAdmin", "TenantAdmin"] };
    const id = await app.submitted({ email: "noted@example.com" });
    await app.addNote(id, "Escalate to billing.", operator);
    expect(await app.noteBodies(id, operator)).toEqual(["Escalate to billing."]);

    await app.forgetUser(user.id);
    expect(await app.requests()).toEqual([]);
    expect(await app.noteBodies(id, operator)).not.toContain("Escalate to billing.");
  });
});

describe("attachments are erased with their request", () => {
  test("the export names the attachment; forget removes the file ref and its bytes", async () => {
    const { fileId } = await reportWithFile();
    expect(await app.storedFiles()).toEqual({ refs: 1, keys: 1 });
    expect(JSON.stringify(await app.exportedRows(reporter.id))).toContain("log.pdf");

    await app.forgetUser(reporter.id, app);
    expect(await app.requests()).toEqual([]);
    expect((await app.fileRequest(app.admin, `/${fileId}`)).status).toBe(404);
    expect(await app.storedFiles()).toEqual(NO_FILES);
  });

  test("forget also removes a file an admin attached to a reply", async () => {
    await replyWithFile(await app.report(reporter), HelpdeskScreens.reply);
    expect(await app.storedFiles()).toEqual({ refs: 1, keys: 1 });
    await app.forgetUser(reporter.id, app);
    expect(await app.storedFiles()).toEqual(NO_FILES);
  });

  test("the retention sweep removes the attachment of an expired request", async () => {
    const { fileId } = await reportWithFile();
    const { db, registry } = app.stack;
    const result = await runRetentionCleanup({
      db,
      registry,
      tenantId: SYSTEM_TENANT_ID,
      preloadedTenantPreset: null,
      files: fileContextFromResolver(app.buildStorageProvider, SYSTEM_TENANT_ID),
      now: clock.now().add({ hours: 400 * DAY_HOURS }),
    });
    expect(result.hardDeleted).toBeGreaterThanOrEqual(1);
    expect(await app.requests()).toEqual([]);
    expect((await app.fileRequest(app.admin, `/${fileId}`)).status).toBe(404);
    expect(await app.storedFiles()).toEqual(NO_FILES);
  });
});

describe("the real maintenance cron cleans the system tenant", () => {
  // An ordinary tenant keeps the fan-out non-empty, so a fix that only works for an empty tenant
  // list cannot pass.
  beforeEach(async () => {
    const tenant = { id: crypto.randomUUID(), key: "acme", name: "ACME Corp" };
    await app.stack.http.writeOk(TenantHandlers.create, tenant, app.admin);
  });

  const helpdeskData = async () => ({
    requests: (await app.requests()).length,
    replies: (await app.replies()).length,
    ...(await app.storedFiles()),
  });

  test("expired requests, replies and their files go, those inside the period stay", async () => {
    await replyWithFile(await app.submitted(), HelpdeskScreens.replyMail);
    await reportWithFile();
    const everything = { requests: 2, replies: 1, refs: 2, keys: 2 };
    expect(await helpdeskData()).toEqual(everything);

    clock.advance({ hours: 30 * DAY_HOURS });
    await app.runJob("data-retention:job:retention-cleanup");
    expect(await helpdeskData()).toEqual(everything);

    clock.advance({ hours: 370 * DAY_HOURS });
    await app.runJob("data-retention:job:retention-cleanup");
    expect(await helpdeskData()).toEqual({ requests: 0, replies: 0, ...NO_FILES });
  });

  test("bytes that never got a file ref are swept after the grace period", async () => {
    const { db } = app.stack;
    const storage = withUploadLedger(app.buildStorageProvider, db, () => clock.now());
    const files = createTenantFileContext(storage, SYSTEM_TENANT_ID);
    const orphanKey = `${SYSTEM_TENANT_ID}/helpdesk/orphan.pdf`;
    await files.writeUploadBytes(orphanKey, PDF_BYTES, "application/pdf");
    expect(listKeys(SYSTEM_TENANT_ID)).toEqual([orphanKey]);

    clock.advance({ hours: 2 });
    await app.runJob("files:job:sweep-orphaned-uploads");
    expect(listKeys(SYSTEM_TENANT_ID)).toEqual([orphanKey]);

    clock.advance({ hours: 30 });
    await app.runJob("files:job:sweep-orphaned-uploads");
    expect(listKeys(SYSTEM_TENANT_ID)).toEqual([]);
    const ledger = await selectMany(db, fileUploadLedgerTable, { tenantId: SYSTEM_TENANT_ID });
    expect(ledger).toEqual([]);
  });

  test("a file ref soft-deleted beyond the grace period is purged with its bytes", async () => {
    const fileId = await app.upload(app.admin, HelpdeskScreens.replyMail, "old.pdf");
    expect((await app.storedFiles()).keys).toBe(1);
    const deleted = await app.fileRequest(app.admin, `/${fileId}`, { method: "DELETE" });
    expect(deleted.status).toBeLessThan(300);
    expect((await app.storedFiles()).refs).toBe(1);

    clock.advance({ hours: 40 * DAY_HOURS });
    await app.runJob("soft-delete:job:cleanup");
    expect(await app.storedFiles()).toEqual(NO_FILES);
  });
});
