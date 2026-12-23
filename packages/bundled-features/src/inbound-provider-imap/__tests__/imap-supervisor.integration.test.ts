// The production path of the supervisor against greenmail (see mail-stage.ts): connect, credential
// secret, poll and watch, ingest. The provider alone is covered in imap-live.integration.test.ts,
// the content of the imported mails in imap-content.integration.test.ts.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import {
  INBOUND_MAIL_PROVIDER_EXTENSION,
  InboundMailAccountStatuses,
  InboundMailFoundationHandlers,
  InboundMailLastErrors,
  type InboundMailProviderPlugin,
  quarantineTable,
} from "../../inbound-mail-foundation/index.ts";
import { imapInboundMailPlugin } from "../feature.ts";
import { greenmailAvailable } from "./greenmail-availability.ts";
import {
  IMAP_PORT,
  LIVE_HOST,
  MAIL_USER,
  mailStackForSuite,
  SMTP_PORT,
  sendTestMail,
  systemAdminOf,
  withInbox,
} from "./mail-stage.ts";
import { buildMailWithTooManyParts, MAILPARSER_MAX_MIME_NODES } from "./too-many-parts-mail.ts";

const available = await greenmailAvailable("imap-supervisor", [
  { host: LIVE_HOST, port: IMAP_PORT },
  { host: LIVE_HOST, port: SMTP_PORT },
]);

// Delivers a mail after the poll fetched, but before the watch opens its mailbox.
const GAP_PROVIDER_KEY = "imap-watch-gap";
let gapSubject = "";
const gapPlugin: InboundMailProviderPlugin = {
  ...imapInboundMailPlugin,
  watch: async (ctx, account, handlers, opts) => {
    await sendTestMail(gapSubject, "gap");
    await waitFor(async () => {
      const hits = await withInbox(MAIL_USER, (client) => client.search({ subject: gapSubject }));
      expect(hits || []).not.toEqual([]);
    });
    const realWatch = imapInboundMailPlugin.watch;
    if (!realWatch) throw new Error("imap plugin lost its watch");
    return realWatch(ctx, account, handlers, opts);
  },
};
const gapProviderFeature = defineFeature("inbound-provider-imap-watch-gap", (r) => {
  r.requires({ features: ["inbound-mail-foundation"] });
  r.applyExtension({
    name: INBOUND_MAIL_PROVIDER_EXTENSION,
    entity: GAP_PROVIDER_KEY,
    ...gapPlugin,
  });
});

// Own greenmail user: a poison mail in the shared testuser inbox would reach the accounts of the
// other IMAP suites running in parallel.
const QUARANTINE_USER = "quarantineuser";

async function withPoisonMail(work: () => Promise<void>): Promise<void> {
  const mail = Buffer.from(buildMailWithTooManyParts(MAILPARSER_MAX_MIME_NODES));
  const appended = await withInbox(QUARANTINE_USER, (client) => client.append("INBOX", mail));
  try {
    await work();
  } finally {
    if (appended) {
      await withInbox(QUARANTINE_USER, (client) =>
        client.messageDelete(String(appended.uid), { uid: true }),
      );
    }
  }
}

describe.skipIf(!available)("supervisor on a greenmail mailbox", () => {
  const { stack, connectInbox, accountRow, subjectsOf, createSupervisor } = mailStackForSuite({
    features: [gapProviderFeature],
  });

  test("a poll ingests a real mail", async () => {
    const admin = userOfNewTenant();
    const accountId = await connectInbox(admin, MAIL_USER);
    const supervisor = createSupervisor();
    // Drain the mailbox first so a dirty greenmail INBOX (above the backfill budget) cannot hide
    // the message we are about to send.
    await supervisor.pollOnce();

    const subject = `foundation-poll-${crypto.randomUUID()}`;
    await sendTestMail(subject, "Hallo aus dem Foundation-Live-Test");

    await waitFor(async () => {
      await supervisor.pollOnce();
      expect(await subjectsOf(admin, accountId)).toContain(subject);
    });
    expect(await accountRow(accountId)).toMatchObject({
      status: InboundMailAccountStatuses.active,
      provider: "imap",
    });
  });

  test.each<[string, string | null]>([
    ["a wrong password", "definitely-wrong"],
    ["a missing credential secret", null],
  ])("%s marks the account auth_error on the poll", async (_name, password) => {
    const accountId = await connectInbox(userOfNewTenant(), MAIL_USER, { password });

    await createSupervisor().pollOnce();

    expect((await accountRow(accountId))?.["status"]).toBe(InboundMailAccountStatuses.authError);
  });

  // Such a mail sits below the watch's uidNext: only the catch-up poll after the watch start can
  // import it before the next tick.
  test("a mail between the poll and the watch start is imported without a tick", async () => {
    const admin = userOfNewTenant();
    const accountId = await connectInbox(admin, MAIL_USER, { provider: GAP_PROVIDER_KEY });
    gapSubject = `watch-gap-${crypto.randomUUID()}`;
    const supervisor = createSupervisor({ maxMessagesPerPoll: 10_000 });
    try {
      await supervisor.start();
      await waitFor(async () => {
        expect(await subjectsOf(admin, accountId)).toContain(gapSubject);
      });
    } finally {
      await supervisor.stop();
    }
  });

  // The poll interval is an hour, so only the watch can do it.
  test("the watch quarantines an unparseable mail and keeps sender and subject", async () => {
    const accountId = await connectInbox(userOfNewTenant(), QUARANTINE_USER);
    const quarantined = () => selectMany(stack.db, quarantineTable, { accountId });
    const ingested: Readonly<Record<string, unknown>>[] = [];
    const supervisor = createSupervisor({
      dispatchWrite: ({ handlerQn, payload, tenantId }) => {
        if (handlerQn === InboundMailFoundationHandlers.ingestMessage && isPlainObject(payload)) {
          ingested.push(payload);
        }
        return stack.dispatcher.write(handlerQn, payload, systemAdminOf({ tenantId }));
      },
    });
    try {
      await supervisor.start();
      await waitFor(async () => {
        expect((await accountRow(accountId))?.["watchState"]).toBe("watching");
      });
      // Mails already in the inbox come with the first poll; only what is added now is the watch's.
      const baseline = (await quarantined()).length;
      ingested.length = 0;

      await withPoisonMail(() =>
        waitFor(async () => {
          expect((await quarantined()).length).toBeGreaterThan(baseline);
          const headerImports = ingested.filter(
            (payload) => payload["contentUnavailableReason"] === "quarantined",
          );
          expect(headerImports.length).toBeGreaterThan(0);
          for (const payload of headerImports) {
            expect(payload["subject"]).toBe("Pathological structure");
            expect(payload["from"]).toContain("alice@example.com");
          }
        }),
      );
    } finally {
      await supervisor.stop();
    }
  });

  test("a quarantine makes the account degraded with messageQuarantined", async () => {
    const accountId = await connectInbox(userOfNewTenant(), QUARANTINE_USER);
    const log: string[] = [];

    await withPoisonMail(() => createSupervisor({ log: (line) => log.push(line) }).pollOnce());

    expect(log.filter((line) => line.includes("health update was rejected"))).toEqual([]);
    expect(await accountRow(accountId)).toMatchObject({
      status: InboundMailAccountStatuses.degraded,
      lastError: InboundMailLastErrors.messageQuarantined,
    });
  });
});
