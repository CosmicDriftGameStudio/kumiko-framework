// Real .eml fixtures through the production path: greenmail mailbox -> IMAP fetch -> supervisor ->
// ingest -> message:content. Covers text, original, attachments, a pathological mail that is
// quarantined, and the immediate sync after a mailbox is re-activated.
//
// Skips visibly when greenmail is down (see mail-stage.ts). Every test starts from an empty INBOX
// of its own greenmail user (contentuser), so a dirty mailbox cannot hide a mail and no other
// suite loses mail.

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  InboundMailAccountStatuses,
  InboundMailFoundationHandlers,
  InboundMailFoundationQueries,
  InboundMailLastErrors,
  type InboundMessageContent,
  inboundMessagesProjectionTable,
  isSenderAuthenticated,
  quarantineTable,
  syncCursorTable,
} from "../../inbound-mail-foundation/index.ts";
import { greenmailAvailable } from "./greenmail-availability.ts";
import {
  IMAP_PORT,
  LIVE_HOST,
  mailStackForSuite,
  plainCredential,
  withInbox,
} from "./mail-stage.ts";
import { buildMailWithTooManyParts, MAILPARSER_MAX_MIME_NODES } from "./too-many-parts-mail.ts";

const CONTENT_USER = "contentuser";

const available = await greenmailAvailable("imap-content", [{ host: LIVE_HOST, port: IMAP_PORT }]);

const appendMail = (eml: Uint8Array) =>
  withInbox(CONTENT_USER, (client) => client.append("INBOX", Buffer.from(eml)));
const appendPoisonMail = () => appendMail(buildMailWithTooManyParts(MAILPARSER_MAX_MIME_NODES));
async function appendFixtures(...names: string[]): Promise<void> {
  for (const name of names) {
    await appendMail(await Bun.file(`${import.meta.dir}/fixtures/${name}.eml`).bytes());
  }
}
const purgeInbox = () =>
  withInbox(CONTENT_USER, async (client) => {
    if (client.mailbox && client.mailbox.exists > 0) await client.messageDelete("1:*");
  });

describe.skipIf(!available)("mail content through greenmail", () => {
  const {
    stack,
    connectInbox,
    disconnect,
    storeCredential,
    accountsOf,
    accountRow,
    createSupervisor,
  } = mailStackForSuite();

  beforeEach(purgeInbox);
  afterAll(purgeInbox);

  const messagesOf = (accountId: string) =>
    selectMany(stack.db, inboundMessagesProjectionTable, { accountId });
  const quarantinedOf = (accountId: string) => selectMany(stack.db, quarantineTable, { accountId });

  async function messageRow(accountId: string, messageIdHeader: string) {
    const row = (await messagesOf(accountId)).find((r) => r["messageIdHeader"] === messageIdHeader);
    if (!row) throw new Error(`message ${messageIdHeader} was not imported`);
    return row;
  }
  const contentOf = async (admin: SessionUser, accountId: string, messageIdHeader: string) =>
    stack.http.queryOk<InboundMessageContent>(
      InboundMailFoundationQueries.messageContent,
      { messageId: (await messageRow(accountId, messageIdHeader))["id"] },
      admin,
    );

  describe("fixtures through greenmail", () => {
    test("text, original and attachments of the ordinary shapes", async () => {
      const admin = userOfNewTenant();
      const accountId = await connectInbox(admin, CONTENT_USER);
      await appendFixtures(
        "html-only",
        "text-with-pdf",
        "inline-logo-and-apple-pdf",
        "forwarded-eml-with-pdf",
      );

      await createSupervisor().pollOnce();

      const html = await contentOf(admin, accountId, "html-only@fixture.test");
      expect(html.contentState).toBe("complete");
      expect(html.bodyRef.endsWith(".eml")).toBe(true);
      const withPdf = await contentOf(admin, accountId, "text-pdf@fixture.test");
      expect(withPdf.bodyText).toBe("Please find the invoice attached.");
      expect(withPdf.attachmentFileIds).toHaveLength(1);
      const inline = await contentOf(admin, accountId, "inline@fixture.test");
      expect(inline.attachmentFileIds).toHaveLength(1);
      expect(inline.skippedAttachments).toEqual([]);
      const forwarded = await contentOf(admin, accountId, "fwd@fixture.test");
      expect(forwarded.bodyText).toContain("The original text from Bob.");
      expect(forwarded.attachmentFileIds).toHaveLength(1);
    });

    test("a mail without sender and a thread of 250 References are imported", async () => {
      const admin = userOfNewTenant();
      const accountId = await connectInbox(admin, CONTENT_USER);
      await appendFixtures("no-from", "many-references");

      await createSupervisor().pollOnce();

      const rows = await messagesOf(accountId);
      expect(rows).toHaveLength(2);
      expect((await accountRow(accountId))?.["status"]).toBe(InboundMailAccountStatuses.active);
    });

    test("an unparseable mail is quarantined, the cursor moves on, acknowledge heals", async () => {
      const admin = userOfNewTenant();
      const accountId = await connectInbox(admin, CONTENT_USER);
      await appendFixtures("text-with-pdf");
      await appendPoisonMail();
      await appendFixtures("html-only");
      const supervisor = createSupervisor();

      await supervisor.pollOnce();

      // Two good mails plus the header-only entry of the quarantined one.
      const imported = await messagesOf(accountId);
      expect(imported).toHaveLength(3);
      expect(
        imported.filter((row) => row["contentUnavailableReason"] === "quarantined"),
      ).toHaveLength(1);
      expect(await quarantinedOf(accountId)).toHaveLength(1);
      expect(await accountRow(accountId)).toMatchObject({
        status: InboundMailAccountStatuses.degraded,
        lastError: InboundMailLastErrors.messageQuarantined,
      });
      expect((await accountsOf(admin))[0]?.quarantinedCount).toBe(1);

      await supervisor.pollOnce();
      expect(await quarantinedOf(accountId)).toHaveLength(1);

      await stack.http.writeOk(
        InboundMailFoundationHandlers.acknowledgeQuarantine,
        { accountId },
        admin,
      );
      await supervisor.pollOnce();
      expect(await accountRow(accountId)).toMatchObject({
        status: InboundMailAccountStatuses.active,
        lastError: null,
      });
    });

    test("the cursor moves past a quarantined mail at the end of a full batch", async () => {
      const admin = userOfNewTenant();
      const accountId = await connectInbox(admin, CONTENT_USER);
      await appendFixtures("text-with-pdf", "html-only");
      await appendPoisonMail();
      await appendFixtures("no-from");
      const supervisor = createSupervisor({ maxMessagesPerPoll: 3 });

      await supervisor.pollOnce();
      expect(await quarantinedOf(accountId)).toHaveLength(1);
      const cursorAfterFirst = await selectMany(stack.db, syncCursorTable, { accountId });
      expect(cursorAfterFirst).toHaveLength(1);

      await supervisor.pollOnce();

      // Three good mails plus the header entry; the poison mail is not quarantined again.
      expect(await messagesOf(accountId)).toHaveLength(4);
      expect(await quarantinedOf(accountId)).toHaveLength(1);
    });
  });

  describe("immediate sync with a real mailbox", () => {
    test("a re-activated mailbox imports the waiting mail without a manual poll", async () => {
      const admin = userOfNewTenant();
      const accountId = await connectInbox(admin, CONTENT_USER);
      await disconnect(admin, accountId);
      await appendFixtures("html-only");
      const supervisor = createSupervisor();
      await supervisor.start();
      try {
        await stack.eventDispatcher?.runOnce();
        expect(await messagesOf(accountId)).toEqual([]);

        await storeCredential(admin, accountId, plainCredential(CONTENT_USER));
        await stack.http.writeOk(
          InboundMailFoundationHandlers.reactivateAccount,
          { accountId },
          admin,
        );

        await waitFor(async () => {
          await stack.eventDispatcher?.runOnce();
          expect(await messagesOf(accountId)).toHaveLength(1);
        });
      } finally {
        await supervisor.stop();
      }
    });
  });

  describe("sender authentication through greenmail", () => {
    const TRUSTED_MX = "mx.fixture.test";

    const trust = (admin: SessionUser, accountId: string, trustedAuthservId: string) =>
      stack.http.writeOk(
        InboundMailFoundationHandlers.setTrustedAuthservId,
        { accountId, trustedAuthservId },
        admin,
      );
    /** The verdict in the message content, which the stored message carries too. */
    async function verdictOn(admin: SessionUser, accountId: string, messageIdHeader: string) {
      const row = await messageRow(accountId, messageIdHeader);
      const { senderAuthentication } = await contentOf(admin, accountId, messageIdHeader);
      expect(JSON.parse(String(row["senderAuthentication"]))).toEqual(senderAuthentication);
      return senderAuthentication;
    }

    test("only the trusted server's own header for the From domain is believed", async () => {
      const admin = userOfNewTenant();
      const accountId = await connectInbox(admin, CONTENT_USER);
      await trust(admin, accountId, TRUSTED_MX);
      await appendFixtures(
        "sender-auth-pass",
        "sender-auth-fail",
        "sender-auth-missing",
        "sender-auth-forged-below",
        "sender-auth-foreign-only",
        "sender-auth-from-mismatch",
      );

      await createSupervisor().pollOnce();

      const passed = await verdictOn(admin, accountId, "auth-pass@fixture.test");
      expect(passed).toEqual({
        authservId: TRUSTED_MX,
        spf: "pass",
        dkim: "pass",
        dkimDomains: ["example.com"],
        dmarc: "pass",
        fromDomain: "example.com",
      });
      expect(isSenderAuthenticated(passed)).toBe(true);
      const failed = await verdictOn(admin, accountId, "auth-fail@fixture.test");
      expect(failed).toMatchObject({ spf: "fail", dkim: "fail", dmarc: "fail" });
      expect(isSenderAuthenticated(failed)).toBe(false);
      const forged = await verdictOn(admin, accountId, "auth-forged-below@fixture.test");
      expect(forged).toMatchObject({ spf: "fail", dkim: "none", dmarc: "fail" });
      expect(isSenderAuthenticated(forged)).toBe(false);
      for (const unproven of ["missing", "foreign", "mismatch"]) {
        expect(await verdictOn(admin, accountId, `auth-${unproven}@fixture.test`)).toBeNull();
      }
    });

    test("nothing is believed until set-trusted-authserv-id names the server", async () => {
      const [untrusting, trusting] = [userOfNewTenant(), userOfNewTenant()];
      const untrustingInbox = await connectInbox(untrusting, CONTENT_USER);
      const trustingInbox = await connectInbox(trusting, CONTENT_USER);
      await trust(trusting, trustingInbox, " MX.Fixture.Test ");
      await appendFixtures("sender-auth-pass");

      await createSupervisor().pollOnce();

      expect(await verdictOn(untrusting, untrustingInbox, "auth-pass@fixture.test")).toBeNull();
      const believed = await verdictOn(trusting, trustingInbox, "auth-pass@fixture.test");
      expect(believed?.authservId).toBe(TRUSTED_MX);
    });
  });
});
