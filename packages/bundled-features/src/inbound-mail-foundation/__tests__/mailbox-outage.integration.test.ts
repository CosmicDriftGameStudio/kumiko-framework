// An outage is not a poison mail: when nothing of the account goes through, nothing is counted or
// quarantined, the mailbox shows the outage and the next interval retries from the same cursor. A
// failure that hits one mail while the others go through is counted, and after three poll intervals
// that mail alone is quarantined, so it holds back no mail behind it.

import { describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  failNextFetchWith,
  seedRejectedInboundMessage,
} from "../../inbound-provider-inmemory/index.ts";
import {
  InboundMailFoundationHandlers,
  InboundRateLimitError,
  InboundTransientError,
} from "../index.ts";
import {
  failIngestWhen,
  intervalClock,
  isIngest,
  mailAdmin,
  mailbox,
  mailStackForSuite,
  mimeOf,
  type SupervisorOverrides,
  syncedMailbox,
} from "./mail-stage.ts";

describe("with file storage", () => {
  const mail = mailStackForSuite();

  /** Polls `intervals` times, one poll interval apart. */
  const pollerWith = (overrides: SupervisorOverrides = {}) => {
    const clock = intervalClock();
    const supervisor = mail.supervisor({ ...overrides, now: clock.now });
    return async (intervals: number) => {
      for (let interval = 0; interval < intervals; interval++) {
        await supervisor.pollOnce();
        clock.nextInterval();
      }
    };
  };

  let appIsDown = false;
  const storeBody = async () => {
    if (appIsDown) throw new Error("app storage is down");
    return "app-store/original";
  };
  const setAppDown = (down: boolean) => {
    appIsDown = down;
  };

  test.each([
    [
      "ingest handler",
      "ingest_unavailable",
      setAppDown,
      { wrapWrite: failIngestWhen(() => appIsDown) },
    ],
    ["key store", "encryption_unavailable", mail.setKmsDown, {}],
    ["file storage", "file_storage_unavailable", mail.setFileStorageDown, {}],
    ["storeBody hook of the app", "file_storage_unavailable", setAppDown, { storeBody }],
  ])(
    "an outage of the %s quarantines nothing, the mails come in afterwards",
    async (_part, lastError, setDown, overrides) => {
      const accountId = await mail.connect(mailAdmin());
      await mail.seed(accountId, "a-1", { text: "mail 1", rawMime: mimeOf("a-1") });
      await mail.seed(accountId, "a-2", { text: "mail 2", rawMime: mimeOf("a-2") });
      const poll = pollerWith(overrides);

      setDown(true);
      await poll(5);
      expect(await mail.mailboxOf(accountId)).toEqual(mailbox({ status: "degraded", lastError }));

      setDown(false);
      await poll(1);
      expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox("a-1", "a-2"));
    },
  );

  test("an outage does not carry an earlier count of a failing mail into quarantine", async () => {
    const accountId = await mail.connect(mailAdmin());
    await mail.seed(accountId, "c-x", { text: "x" });
    await mail.seed(accountId, "c-y", { text: "y" });
    let failing = true;
    const poll = pollerWith({ wrapWrite: failIngestWhen((id) => failing && id === "c-x") });
    await poll(1);
    const counted = await mail.mailboxOf(accountId);
    expect(counted).toMatchObject({ messages: ["c-y"], quarantined: [], failures: [1] });

    failing = false;
    mail.setKmsDown(true);
    await poll(5);
    expect(await mail.mailboxOf(accountId)).toEqual({
      ...counted,
      status: "degraded",
      lastError: "encryption_unavailable",
    });

    mail.setKmsDown(false);
    await poll(1);
    expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox("c-x", "c-y"));
  });

  test.each([
    ["ingest", failIngestWhen((id, headerOnly) => !headerOnly && id === "b-poison"), "no file"],
    ["storage write", failIngestWhen(() => false), "b-poison"],
  ])(
    "a mail whose %s keeps failing is quarantined after three intervals and stays visible",
    async (_step, wrapWrite, unstorable) => {
      const accountId = await mail.connect(mailAdmin());
      for (const id of ["b-1", "b-2", "b-poison"]) {
        await mail.seed(accountId, id, { text: "text", rawMime: mimeOf(id) });
      }
      mail.setFileStorageDown((data) => new TextDecoder().decode(data).includes(unstorable));
      const poll = pollerWith({ wrapWrite });

      for (const failures of [[1], [2]]) {
        await poll(1);
        const held = mailbox({ messages: ["b-1", "b-2"], failures });
        expect(await mail.mailboxOf(accountId)).toEqual(held);
      }
      await poll(1);
      expect(await mail.mailboxOf(accountId)).toEqual({
        ...syncedMailbox("b-1", "b-2", "b-poison"),
        status: "degraded",
        lastError: "message_quarantined",
        quarantined: ["b-poison ingest_failed"],
      });
      const rows = await mail.rowsOf(accountId).messages();
      expect(rows.find((row) => row["messageIdHeader"] === "b-poison@example.com")).toMatchObject({
        contentState: "unavailable",
        contentUnavailableReason: "quarantined",
      });
    },
  );

  test("two failing mails of one poll stay counted without a new mail", async () => {
    const accountId = await mail.connect(mailAdmin());
    for (const id of ["p-1", "p-ok", "p-2"]) await mail.seed(accountId, id, { text: id });
    const wrapWrite = failIngestWhen((id, headerOnly) => !headerOnly && id !== "p-ok");
    await pollerWith({ wrapWrite })(3);
    const { quarantined } = await mail.mailboxOf(accountId);
    expect(quarantined).toEqual(["p-1 ingest_failed", "p-2 ingest_failed"]);
  });

  test("a poison mail at the end of a full batch holds back no mail behind it", async () => {
    const accountId = await mail.connect(mailAdmin());
    const ids = Array.from({ length: 25 }, (_, index) =>
      index === 19 ? "c-poison" : `c-${index}`,
    );
    for (const id of ids) await mail.seed(accountId, id, { text: id });
    const wrapWrite = failIngestWhen((id, headerOnly) => !headerOnly && id === "c-poison");
    // The quarantining third poll has used up its message budget; the fourth takes the last five.
    await pollerWith({ wrapWrite, maxMessagesPerPoll: 20 })(4);
    expect(await mail.mailboxOf(accountId)).toMatchObject({
      messages: ids.toSorted(),
      quarantined: ["c-poison ingest_failed"],
    });
  });

  test("polls within one interval count a failure once", async () => {
    const accountId = await mail.connect(mailAdmin());
    await mail.seed(accountId, "d-1", { text: "good" });
    await mail.seed(accountId, "d-poison", { text: "bad" });
    const wrapWrite = failIngestWhen((id) => id === "d-poison");
    const supervisor = mail.supervisor({ wrapWrite, now: intervalClock().now });
    for (let poll = 0; poll < 3; poll++) await supervisor.pollOnce();
    const { failures, quarantined } = await mail.mailboxOf(accountId);
    expect({ failures, quarantined }).toEqual({ failures: [1], quarantined: [] });
  });

  test("manual and wake syncs never count a failure", async () => {
    const wrapWrite = failIngestWhen((id) => id === "e-poison");
    const supervisor = mail.supervisor({ wrapWrite });
    await supervisor.start();
    const accountId = await mail.connect(mailAdmin());
    await mail.seed(accountId, "e-1", { text: "good" });
    await mail.seed(accountId, "e-poison", { text: "bad" });
    // The connect event wakes the supervisor of the process.
    await mail.stack.eventDispatcher?.runOnce();
    await waitFor(async () => {
      expect((await mail.mailboxOf(accountId)).messages).toEqual(["e-1"]);
    });
    for (let sync = 0; sync < 4; sync++) await supervisor.syncAccountNow(accountId);
    const { failures, quarantined } = await mail.mailboxOf(accountId);
    expect({ failures, quarantined }).toEqual({ failures: [], quarantined: [] });
  });

  test("stop waits for a sync that is still running", async () => {
    const accountId = await mail.connect(mailAdmin());
    await mail.seed(accountId, "s-1", { text: "slow" });
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const supervisor = mail.supervisor({
      wrapWrite: (write) => async (args) => {
        if (isIngest(args)) {
          reached.resolve();
          await release.promise;
        }
        return write(args);
      },
    });
    const sync = supervisor.syncAccountNow(accountId);
    await reached.promise;
    let stopped = false;
    const stopping = supervisor.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(stopped).toBe(false);

    release.resolve();
    await Promise.all([sync, stopping]);
    expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox("s-1"));
  });
});

describe("without file storage", () => {
  const mail = mailStackForSuite({ withoutFiles: true });

  test.each([
    ["connection_failed", () => new InboundTransientError("provider said no")],
    ["rate_limited", () => new InboundRateLimitError("provider said no", 1000)],
  ])(
    "the third failed poll in a row shows %s, the next success restores the mailbox",
    async (lastError, failure) => {
      const accountId = await mail.connect(mailAdmin());
      const supervisor = mail.supervisor();
      const failedPoll = async () => {
        failNextFetchWith(accountId, failure());
        await supervisor.pollOnce();
        return mail.mailboxOf(accountId);
      };
      expect(await failedPoll()).toEqual(mailbox());
      expect(await failedPoll()).toEqual(mailbox());
      expect(await failedPoll()).toEqual(mailbox({ status: "degraded", lastError }));
      expect(JSON.stringify(await mail.accountRow(accountId))).not.toContain("provider said no");

      await supervisor.pollOnce();
      expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox());
    },
  );

  test("an unparseable mail is quarantined once, acknowledging restores the mailbox", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);
    const listed = async () => (await mail.listedAccounts(admin)).get(accountId);
    await mail.seed(accountId, "good-1", { text: "fine" });
    seedRejectedInboundMessage(accountId, "poison");
    await mail.seed(accountId, "good-2", { text: "fine too" });
    const supervisor = mail.supervisor();
    const quarantined = {
      ...syncedMailbox("good-1", "good-2"),
      status: "degraded",
      lastError: "message_quarantined",
      quarantined: ["poison unparseable"],
    };

    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toEqual(quarantined);
    const { lastError } = quarantined;
    expect(await listed()).toMatchObject({ quarantinedCount: 1, lastError });

    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toEqual(quarantined);
    seedRejectedInboundMessage(accountId, "poison");
    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toEqual(quarantined);

    const { acknowledgeQuarantine } = InboundMailFoundationHandlers;
    await mail.stack.http.writeOk(acknowledgeQuarantine, { accountId }, admin);
    await supervisor.pollOnce();
    const restored = { status: "active", lastError: null };
    expect(await mail.mailboxOf(accountId)).toMatchObject(restored);
    expect(await listed()).toMatchObject({ ...restored, quarantinedCount: 0 });
  });

  test("a mail with an original is imported without it and the mailbox says why", async () => {
    const accountId = await mail.connect(mailAdmin());
    const data = new Uint8Array([1, 2, 3]);
    await mail.seed(accountId, "needs-storage", {
      text: "body",
      rawMime: mimeOf("body"),
      attachments: [{ fileName: "a.pdf", mimeType: "application/pdf", data }],
    });
    await mail.supervisor().pollOnce();
    expect(await mail.mailboxOf(accountId)).toEqual({
      ...syncedMailbox("needs-storage"),
      status: "degraded",
      lastError: "file_storage_unavailable",
    });
    const [message] = await mail.rowsOf(accountId).messages();
    expect(message?.["contentState"]).toBe("unavailable");
  });
});
