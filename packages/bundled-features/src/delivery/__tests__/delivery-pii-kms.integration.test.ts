// Delivery-attempt log under KMS: recipientAddress is written via
// LOW-LEVEL append() in attempt-log.ts — the event-PII catalog must cover
// it. Stored event + projected row carry ciphertext under the recipient's
// DEK, the outgoing mail still reaches the PLAINTEXT address, the admin
// log.query decrypts for display, and erasing the recipient's key flips
// the log entry to [[erased]] without touching the append-only stream.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  type NotifyFn,
  qn,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { DELIVERY_ATTEMPT_EVENT } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable, notificationPreferencesTable } from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";

const emailTransport = createInMemoryTransport();
const testEmail = (userId: string | number) => `user-${userId}@test.com`;

const admin = TestUsers.admin;
const recipient = createTestUser({ id: 7, roles: ["User"] });
// Never erased: the erase test above shreds `recipient`'s key for the rest of the file.
const unaffectedRecipient = createTestUser({ id: 8, roles: ["User"] });

const appFeature = defineFeature("app", (r) => {
  r.requires({ features: ["delivery"] });

  r.writeHandler(
    defineWriteHandler({
      name: "ping",
      schema: z.object({ toUserId: z.string() }),
      handler: async (event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        await notify(qn("app", "notify", "pinged"), {
          to: event.payload.toUserId,
          data: { title: "Ping", body: "Du wurdest angepingt" },
        });
        return { isSuccess: true, data: { sent: true } };
      },
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    }),
  );

  r.writeHandler(
    defineWriteHandler({
      name: "ping-direct",
      schema: z.object({ email: z.string(), subjectId: z.string() }),
      handler: async (event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        await notify(qn("app", "notify", "pinged"), {
          route: { email: event.payload.email },
          recipientId: event.payload.subjectId,
          data: { title: "Ping", body: "Du wurdest angepingt" },
        });
        return { isSuccess: true, data: { sent: true } };
      },
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    }),
  );
});

let stack: TestStack;
let kms: InMemoryKmsAdapter;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createDeliveryFeature(),
      createPlainFallbackEmailFeature({
        transport: emailTransport,
        resolveEmail: async (userId) => testEmail(userId),
      }),
      appFeature,
    ],
    extraContext: (deps) => createDeliveryTestContext(deps),
  });

  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

// ONE kms for the whole file: rows persist across tests, so a fresh adapter
// per test would orphan earlier ciphertext (decrypt fails loud on KeyNotFound).
beforeEach(() => {
  kms ??= new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
  emailTransport.sent.length = 0;
});

afterAll(() => {
  resetPiiSubjectKmsForTests();
});

async function pingRecipient(toUserId = recipient.id): Promise<void> {
  await stack.http.writeOk(qn("app", "write", "ping"), { toUserId }, admin);
}

describe("delivery attempt log under KMS", () => {
  test("mail goes to the plaintext address; event + row store ciphertext", async () => {
    await pingRecipient();

    expect(emailTransport.sent.length).toBe(1);
    expect(emailTransport.sent[0]?.to).toBe(testEmail(recipient.id));

    const events = await selectMany(stack.db, eventsTable, { type: DELIVERY_ATTEMPT_EVENT });
    const sent = events
      .map((e) => e["payload"] as Record<string, unknown>)
      .find((p) => p["channel"] === "email" && p["status"] === "sent");
    expect(sent).toBeDefined();
    expect(isPiiCiphertext(sent?.["recipientAddress"])).toBe(true);
    expect(String(sent?.["recipientAddress"])).toContain(`user:${recipient.id}`);
    expect(sent?.["recipientId"]).toBe(recipient.id);

    const rows = await selectMany(stack.db, deliveryAttemptsTable, {
      recipientId: recipient.id,
      channel: "email",
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(isPiiCiphertext(rows[0]?.["recipientAddress"])).toBe(true);
  });

  test("admin log.query decrypts for display; after key-erase it shows [[erased]]", async () => {
    await pingRecipient();

    const before = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "delivery:query:log",
      { limit: 100 },
      admin,
    );
    const entry = before.rows.find(
      (r) => r["recipientId"] === recipient.id && r["channel"] === "email",
    );
    expect(entry?.["recipient"]).toBe("u***@test.com");

    await kms.eraseKey({ kind: "user", userId: recipient.id });

    const after = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "delivery:query:log",
      { limit: 100 },
      admin,
    );
    const erased = after.rows.find(
      (r) => r["recipientId"] === recipient.id && r["channel"] === "email",
    );
    expect(erased?.["recipient"]).toBe(PII_ERASED_SENTINEL);
  });

  // route:{email} (no user account, e.g. a share-token
  // recipient) carries recipientId so recipientAddress is encrypted under
  // that subject too, not left plaintext.
  test("route:{email} with recipientId ciphers recipientAddress under that subject; erasing it doesn't touch other subjects", async () => {
    const directEmail = "share-recipient@test.com";
    const subjectId = "share-token-330";

    await stack.http.writeOk(
      qn("app", "write", "ping-direct"),
      { email: directEmail, subjectId },
      admin,
    );
    await pingRecipient(unaffectedRecipient.id);

    const events = await selectMany(stack.db, eventsTable, { type: DELIVERY_ATTEMPT_EVENT });
    const direct = events
      .map((e) => e["payload"] as Record<string, unknown>)
      .find((p) => p["channel"] === "email" && p["recipientId"] === subjectId);
    expect(direct).toBeDefined();
    expect(isPiiCiphertext(direct?.["recipientAddress"])).toBe(true);
    expect(String(direct?.["recipientAddress"])).toContain(`user:${subjectId}`);

    const rowsBefore = await selectMany(stack.db, deliveryAttemptsTable, {
      recipientId: subjectId,
      channel: "email",
    });
    expect(rowsBefore.length).toBeGreaterThan(0);
    expect(isPiiCiphertext(rowsBefore[0]?.["recipientAddress"])).toBe(true);

    // Snapshot the plain `to:` recipient's entry before erasing the
    // share-token subject, to prove the erase below is subject-scoped.
    const beforeErase = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "delivery:query:log",
      { limit: 100 },
      admin,
    );
    const otherSubjectBefore = beforeErase.rows.find(
      (r) => r["recipientId"] === unaffectedRecipient.id && r["channel"] === "email",
    )?.["recipient"];
    // Guard against a vacuous pass: if the row fell outside the `limit 100`
    // window, both sides below would be `undefined` and the "unaffected"
    // assertion would prove nothing.
    expect(otherSubjectBefore).toBeDefined();
    expect(otherSubjectBefore).not.toBe(PII_ERASED_SENTINEL);

    await kms.eraseKey({ kind: "user", userId: subjectId });

    const after = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "delivery:query:log",
      { limit: 100 },
      admin,
    );
    const shredded = after.rows.find(
      (r) => r["recipientId"] === subjectId && r["channel"] === "email",
    );
    expect(shredded?.["recipient"]).toBe(PII_ERASED_SENTINEL);

    // Other subjects (e.g. the plain `to:` recipient) are unaffected by the
    // share-token subject's erasure.
    const otherSubjectAfter = after.rows.find(
      (r) => r["recipientId"] === unaffectedRecipient.id && r["channel"] === "email",
    )?.["recipient"];
    expect(otherSubjectAfter).toBe(otherSubjectBefore);
  });
});
