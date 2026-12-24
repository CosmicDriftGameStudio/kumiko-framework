import { expect, test } from "bun:test";
import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { fileRefEntity, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { FORGOTTEN_KEYS_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import { readableEventsOf } from "../../shared/__tests__/readable-events.ts";
import { HELPDESK_REQUEST_ENTITY, HELPDESK_UPLOAD_FIELD } from "../web/constants.ts";
import { helpdeskStage, PDF_BYTES } from "./helpdesk-test-stack.ts";

const app = helpdeskStage({}, { encrypted: true });
const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

const destroyForgottenKeys = () => drainEventConsumers(app.stack, [FORGOTTEN_KEYS_CONSUMER_NAME]);

async function attachToRequest(requestId: string): Promise<void> {
  const storageKey = `${SYSTEM_TENANT_ID}/helpdesk/log.pdf`;
  const storage = await app.buildStorageProvider(SYSTEM_TENANT_ID);
  await storage.write(storageKey, PDF_BYTES, "application/pdf");
  const attached = await fileRefExecutor.create(
    {
      storageKey,
      fileName: "log.pdf",
      mimeType: "application/pdf",
      size: PDF_BYTES.length,
      entityType: HELPDESK_REQUEST_ENTITY,
      entityId: requestId,
      fieldName: HELPDESK_UPLOAD_FIELD,
    },
    app.admin,
    app.systemDb(),
  );
  expect(attached.isSuccess).toBe(true);
}

/** What the delivery log still gives away about each mail that went out for the request. */
async function readableMailsAbout(requestId: string): Promise<string[]> {
  const attempts = await selectMany(app.stack.db, deliveryAttemptsTable, {
    recipientId: requestId,
  });
  return Promise.all(attempts.map(({ id }) => readableEventsOf(app.stack.db, String(id))));
}

// The log keeps addresses shortened.
test("the address of a forgotten request is unreadable in the delivery log, that of another request stays", async () => {
  const forgotten = await app.submitted({ email: "ada@example.test" });
  const kept = await app.submitted({ email: "grace@example.test" });
  const mails = await readableMailsAbout(forgotten);
  expect(mails.length).toBeGreaterThan(0);
  expect(mails.join()).toContain("a***@example.test");

  const reporter = await app.seedReporter("ada@example.test");
  await app.forgetUser(reporter.id, app);
  await destroyForgottenKeys();

  expect(await readableMailsAbout(forgotten)).toHaveLength(mails.length);
  expect((await readableMailsAbout(forgotten)).join()).not.toContain("a***@example.test");
  expect((await readableMailsAbout(kept)).join()).toContain("g***@example.test");
});

test("a forget that fails halfway destroys no key, and the next run erases request and reply", async () => {
  const email = "ada@example.test";
  const reporter = await app.seedReporter(email);
  const requestId = await app.submitted({ email, message: "Question of Ada" });
  await app.reply(requestId, "Answer for Ada");
  const replyId = String((await app.replies())[0]?.["id"]);
  await attachToRequest(requestId);

  // Replies are erased first; the attachment of the request then fails without a file storage.
  await expect(app.forgetUser(reporter.id)).rejects.toThrow("no file storage resolvable");
  await destroyForgottenKeys();
  expect(await app.replies()).toHaveLength(1);
  expect(await readableEventsOf(app.stack.db, replyId)).toContain("Answer for Ada");
  expect(await readableEventsOf(app.stack.db, requestId)).toContain("Question of Ada");

  await app.forgetUser(reporter.id, app);
  await destroyForgottenKeys();
  expect(await app.requests()).toEqual([]);
  expect(await app.replies()).toEqual([]);
  expect(await readableEventsOf(app.stack.db, replyId)).not.toContain("Ada");
  expect(await readableEventsOf(app.stack.db, requestId)).not.toMatch(/Ada|ada@/);
});
