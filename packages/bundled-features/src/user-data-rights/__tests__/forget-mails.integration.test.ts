// The default mail about a finished deletion, for apps that pass no callback of their own.
import { beforeEach, describe, expect, test } from "bun:test";
import { isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import { createMailFoundationFeature, tenantMailTransport } from "../../mail-foundation/index.ts";
import {
  createMailTransportInMemoryFeature,
  getInbox,
} from "../../mail-transport-inmemory/index.ts";
import { USER_STATUS } from "../../user/index.ts";
import { makeDefaultDeletionExecutedEmail } from "../lib/default-mailers.ts";
import { dataRightsSuite, encryptedAccounts, newTenantId } from "./data-rights-stage.ts";

const mailDefaults = { appName: "Acme" };
const SUBJECT = "Dein Konto wurde gelöscht";
const mailFeatures = () => [
  createMailFoundationFeature(),
  createMailTransportInMemoryFeature(),
  localeDe(),
];

// The job has no request, so it has to find the tenant's transport through the config resolver.
describe("without the email channel", () => {
  const { stack, dueMember, statusOf, runForgetJob, storedText, recordedEmails } = dataRightsSuite({
    rights: { mailDefaults },
    fileStore: createInMemoryFileProvider(),
    features: [...mailFeatures(), ...authMailRendererFeatures()],
    config: { "mail-foundation:config:provider": "inmemory" },
  });
  const { expectShredded } = encryptedAccounts();
  beforeEach(() => seedAuthMailTemplates(stack));

  test("the job mails over the tenant's transport and keeps no readable address", async () => {
    const alice = await dueMember({ email: "bridge-delete@example.test", locale: "de" });
    await runForgetJob();
    expect(await statusOf(alice)).toBe(USER_STATUS.Deleted);
    const inbox = getInbox(alice.tenantId);
    expect(inbox.map(({ to }) => to)).toEqual([alice.email]);
    expect(inbox[0]?.subject).toContain(SUBJECT);
    expect(inbox[0]?.html).toContain("endgültig");

    const { previous } = await recordedEmails(alice);
    expect(previous.some(isPiiCiphertext)).toBe(true);
    await expectShredded(previous, alice.id);
    expect(await storedText()).not.toContain(alice.email);
  });
});

describe("with the email channel", () => {
  const { stack, sent, transport, dueMember, runForgetJob } = dataRightsSuite({
    rights: { mailDefaults },
    fileStore: createInMemoryFileProvider(),
    features: mailFeatures(),
    delivery: { tenantTransport: tenantMailTransport },
  });
  encryptedAccounts();

  test("a tenant without a provider mails over the app's transport, without a trace", async () => {
    const alice = await dueMember({ email: "channel-delete@example.test", locale: "de" });
    await runForgetJob();
    expect(sent.map(({ to }) => to)).toEqual([alice.email]);
    expect(sent[0]?.subject).toContain(SUBJECT);
    expect(getInbox(alice.tenantId)).toHaveLength(0);
    expect(await selectMany(stack.db, deliveryAttemptsTable, {})).toHaveLength(0);
  });

  function mail(userEmail: string, emailStopped = false) {
    const send = makeDefaultDeletionExecutedEmail(
      {
        registry: stack.registry,
        db: stack.db,
        resolveTransport: async () => {
          throw new Error("transport fallback must not be used while the email channel is mounted");
        },
        configFor: () => undefined,
        isEmailStopped: async () => emailStopped,
      },
      mailDefaults,
    );
    const tenantIds: TenantId[] = [newTenantId()];
    const executedAt = "2026-07-30T09:05:00Z";
    return send({
      userId: crypto.randomUUID(),
      userEmail,
      userLocale: "de",
      tenantIds,
      executedAt,
    });
  }

  test.each([
    ["a reserved address", "guest-1@guests.invalid", false, 0],
    ["an emergency stop of all mails", "alice@example.test", true, 0],
    ["neither of them", "alice@example.test", false, 1],
  ])("%s counts as done", async (_case, address, stopped, mails) => {
    await expect(mail(address, stopped)).resolves.toBeUndefined();
    expect(sent).toHaveLength(mails);
  });

  test("a transport that is down fails the mail", async () => {
    transport.failNext = { message: "smtp down" };
    await expect(mail("alice@example.test")).rejects.toThrow("smtp down");
  });
});
