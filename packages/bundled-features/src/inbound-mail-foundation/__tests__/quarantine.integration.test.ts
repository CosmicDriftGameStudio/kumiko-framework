// Mails that could not be imported wait in the quarantine list. Whoever may manage the mailbox
// acknowledges them or asks for a retry; the next sync then loads them, or they stay visible.

import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf } from "@cosmicdrift/kumiko-testing/helpers";
import {
  seedRejectedInboundMessage,
  setInboundFullContent,
} from "../../inbound-provider-inmemory/index.ts";
import { inboundMessageAggregateId } from "../aggregate-id.ts";
import { InboundMailFoundationHandlers, InboundMailFoundationQueries } from "../constants.ts";
import { INBOUND_MAIL_FOUNDATION_I18N } from "../i18n.ts";
import { resolveInboundMailRoles } from "../mail-roles.ts";
import { QUARANTINE_REASON_CODES } from "../quarantine-entities.ts";
import {
  createMailQuarantineScreen,
  QUARANTINE_REASON_OPTION_KEY_PREFIX,
} from "../quarantine-screens.ts";
import { createMailAccountListScreen } from "../screens.ts";
import {
  failIngestWhen,
  intervalClock,
  mailAdmin,
  mailStackForSuite,
  rawMsg,
  type SupervisorOverrides,
} from "./mail-stage.ts";

const { acknowledgeQuarantine, retryQuarantinedMessage } = InboundMailFoundationHandlers;
const mailRoles = resolveInboundMailRoles();
const quarantineScreen = createMailQuarantineScreen(mailRoles);

const mail = mailStackForSuite();

type QuarantineRow = Record<string, unknown> & { readonly providerMessageId: string };
async function listed(user: SessionUser, accountId?: string) {
  const { rows } = await mail.stack.http.queryOk<{ rows: QuarantineRow[] }>(
    InboundMailFoundationQueries.listQuarantine,
    accountId === undefined ? {} : { accountId },
    user,
  );
  return rows.toSorted((a, b) => a.providerMessageId.localeCompare(b.providerMessageId));
}
const idsFor = async (user: SessionUser, accountId?: string) =>
  (await listed(user, accountId)).map((row) => row.providerMessageId);

/** A mailbox whose supervisor polls once per `poll`, one interval after the last one. */
async function mailboxWith(overrides: SupervisorOverrides = {}) {
  const admin = mailAdmin();
  const accountId = await mail.connect(admin);
  const clock = intervalClock();
  const supervisor = mail.supervisor({ now: clock.now, ...overrides });
  const poll = async () => {
    await supervisor.pollOnce();
    clock.nextInterval();
  };
  return {
    admin,
    accountId,
    poll,
    makeReadable: (providerMessageId: string) =>
      setInboundFullContent(accountId, rawMsg({ providerMessageId, text: "readable now" })),
    retry: (providerMessageId: string) =>
      mail.stack.http.writeOk(retryQuarantinedMessage, { accountId, providerMessageId }, admin),
    messageRow: async (providerMessageId: string) => {
      const id = inboundMessageAggregateId(accountId, providerMessageId);
      return (await mail.rowsOf(accountId).messages()).find((row) => row["id"] === id);
    },
  };
}

/** Quarantines "poison": its ingest fails on three polls, then only its headers are imported. */
async function mailboxWithPoison() {
  const wrapWrite = failIngestWhen((id, headerOnly) => id === "poison" && !headerOnly);
  const mailbox = await mailboxWith({ wrapWrite });
  await mail.seed(mailbox.accountId, "poison", { text: "bad" });
  // Proves that the ingest works; otherwise the failure is an outage and never counted.
  await mail.seed(mailbox.accountId, "good", { text: "ok" });
  for (const _failure of ["first", "second", "third"]) await mailbox.poll();
  expect(await idsFor(mailbox.admin, mailbox.accountId)).toEqual(["poison"]);
  return mailbox;
}

describe("quarantine list", () => {
  test("shows sender and subject from the imported headers, null without them", async () => {
    const { admin, accountId, poll } = await mailboxWithPoison();
    seedRejectedInboundMessage(accountId, "rejected");
    await poll();
    expect(await listed(admin, accountId)).toEqual([
      expect.objectContaining({
        providerMessageId: "poison",
        sender: "sender@example.com",
        subject: "Subject poison",
        reason: "ingest_failed",
        retryRequestedAt: null,
      }),
      expect.objectContaining({ providerMessageId: "rejected", sender: null, subject: null }),
    ]);
  });

  test("a personal mailbox's quarantine is seen and managed by its owner only", async () => {
    const { connector, owner, accountId } = await mail.connectPersonal();
    const sharedId = await mail.connect(connector);
    seedRejectedInboundMessage(accountId, "p-1");
    seedRejectedInboundMessage(accountId, "p-2");
    seedRejectedInboundMessage(sharedId, "s-1");
    await mail.supervisor().pollOnce();
    const tenantAdmin = colleagueOf(owner);
    const payload = { accountId, providerMessageId: "p-1" };

    for (const other of [colleagueOf(owner, ["User"]), tenantAdmin]) {
      expect(await idsFor(other, accountId)).toEqual([]);
      expect(await idsFor(other)).not.toContain("p-1");
      for (const handler of [acknowledgeQuarantine, retryQuarantinedMessage]) {
        expect(await mail.outcome(other, handler, payload)).toBe("403 not_mailbox_owner");
      }
    }
    expect(await listed(owner, accountId)).toEqual([
      expect.objectContaining({ providerMessageId: "p-1", retryRequestedAt: null }),
      expect.objectContaining({ providerMessageId: "p-2", retryRequestedAt: null }),
    ]);
    expect(await mail.outcome(owner, retryQuarantinedMessage, payload)).toBe("200");
    expect((await listed(owner, accountId)).map((row) => typeof row["retryRequestedAt"])).toEqual([
      "string",
      "object",
    ]);
    expect(await mail.outcome(owner, acknowledgeQuarantine, payload)).toBe("200");
    expect(await idsFor(owner, accountId)).toEqual(["p-2"]);

    expect(await idsFor(tenantAdmin)).toEqual(["s-1"]);
    const shared = { accountId: sharedId, providerMessageId: "s-1" };
    expect(await mail.outcome(tenantAdmin, acknowledgeQuarantine, shared)).toBe("200");
    expect(await idsFor(tenantAdmin, sharedId)).toEqual([]);
  });
});

describe("retry", () => {
  test("a mail that is not quarantined is not found", async () => {
    const { admin, accountId } = await mailboxWith();
    const payload = { accountId, providerMessageId: "nope" };
    expect(await mail.outcome(admin, retryQuarantinedMessage, payload)).toBe(
      "404 mail_quarantine_not_found",
    );
  });

  test("a mail imported with its headers only gets its content", async () => {
    const { admin, accountId, poll, makeReadable, retry, messageRow } = await mailboxWithPoison();
    expect((await messageRow("poison"))?.["contentState"]).toBe("unavailable");
    makeReadable("poison");
    await retry("poison");
    await poll();
    expect(await idsFor(admin, accountId)).toEqual([]);
    expect(await messageRow("poison")).toMatchObject({
      contentState: "complete",
      contentUnavailableReason: null,
    });
  });

  test("a mail that never had an entry is imported in full", async () => {
    const { admin, accountId, poll, makeReadable, retry, messageRow } = await mailboxWith();
    seedRejectedInboundMessage(accountId, "rejected");
    await poll();
    expect(await idsFor(admin, accountId)).toEqual(["rejected"]);
    expect(await messageRow("rejected")).toBeUndefined();
    makeReadable("rejected");
    await retry("rejected");
    await poll();
    expect(await idsFor(admin, accountId)).toEqual([]);
    expect((await messageRow("rejected"))?.["contentState"]).toBe("complete");
  });

  test("a mail that still cannot be loaded stays listed, its request is used up", async () => {
    const { admin, accountId, poll, retry } = await mailboxWith();
    seedRejectedInboundMessage(accountId, "rejected");
    await poll();
    await retry("rejected");
    await poll();
    expect(await listed(admin, accountId)).toEqual([
      expect.objectContaining({ providerMessageId: "rejected", retryRequestedAt: null }),
    ]);
  });

  test("runs although a stuck mail holds the cursor", async () => {
    const wrapWrite = failIngestWhen((id) => id === "stuck");
    const { admin, accountId, poll, makeReadable, retry } = await mailboxWith({ wrapWrite });
    seedRejectedInboundMessage(accountId, "rejected");
    await poll();
    expect(await idsFor(admin, accountId)).toEqual(["rejected"]);
    // The good mail behind it proves the ingest works, so "stuck" is counted, not an outage.
    await mail.seed(accountId, "stuck", { text: "stuck" });
    await mail.seed(accountId, "good", { text: "ok" });
    makeReadable("rejected");
    await retry("rejected");
    await poll();
    const { messages, quarantined } = await mail.mailboxOf(accountId);
    expect({ messages, quarantined }).toEqual({ messages: ["good", "rejected"], quarantined: [] });
  });

  test("asked for during an outage it runs after the recovery, without a new click", async () => {
    let ingestDown = false;
    const mailbox = await mailboxWith({ wrapWrite: failIngestWhen(() => ingestDown) });
    const { admin, accountId, poll, makeReadable, retry, messageRow } = mailbox;
    seedRejectedInboundMessage(accountId, "rejected");
    await poll();
    makeReadable("rejected");
    await retry("rejected");

    mail.setKmsDown(true);
    await poll();
    mail.setKmsDown(false);
    await mail.seed(accountId, "new", { text: "new" });
    ingestDown = true;
    await poll();
    const [waiting] = await listed(admin, accountId);
    expect(waiting?.["retryRequestedAt"]).toEqual(expect.any(String));

    ingestDown = false;
    await poll();
    expect(await idsFor(admin, accountId)).toEqual([]);
    expect((await messageRow("rejected"))?.["contentState"]).toBe("complete");
  });
});

describe("quarantine screen", () => {
  test("lists sender, subject, reason and date, with a translated reason per code", () => {
    const fields = quarantineScreen.columns.map((column) =>
      typeof column === "string" ? column : column.field,
    );
    expect(fields).toEqual(["sender", "subject", "reason", "accountName", "quarantinedAt"]);
    for (const code of QUARANTINE_REASON_CODES) {
      const key = `${QUARANTINE_REASON_OPTION_KEY_PREFIX}${code}`;
      expect(INBOUND_MAIL_FOUNDATION_I18N).toHaveProperty([key]);
    }
    expect(quarantineScreen.rowActions?.map(({ id }) => id)).toEqual(["retry", "acknowledge"]);
  });

  test("its retry action flags the row and is then hidden for it", async () => {
    const { admin, accountId, poll } = await mailboxWith();
    seedRejectedInboundMessage(accountId, "rejected");
    await poll();
    const retry = quarantineScreen.rowActions?.find(({ id }) => id === "retry");
    if (retry?.kind !== "writeHandler" || !retry.payload || !("map" in retry.payload)) {
      throw new Error("expected the retry row action to map row fields into the payload");
    }
    const [row] = await listed(admin, accountId);
    const payload = Object.fromEntries(
      Object.entries(retry.payload.map).map(([target, source]) => [target, row?.[String(source)]]),
    );
    expect(await mail.outcome(admin, retry.handler, payload)).toBe("200");
    const [flagged] = await listed(admin, accountId);
    expect(flagged?.["retryRequestedAt"]).toEqual(expect.any(String));
    expect(retry.visible).toEqual({ field: "retryRequestedAt", eq: null });
  });

  test("the mailbox list opens it only for a mailbox with open quarantine", () => {
    const { rowActions } = createMailAccountListScreen(mailRoles);
    expect(rowActions?.find(({ id }) => id === "quarantine")).toMatchObject({
      kind: "navigate",
      screen: quarantineScreen.id,
      visible: { field: "hasOpenQuarantine", eq: true },
    });
  });
});
