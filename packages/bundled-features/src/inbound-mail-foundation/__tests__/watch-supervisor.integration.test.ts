// The supervisor's life cycle around a mailbox: polling, the live watch and its catch-up poll, the
// Redis leases that keep several workers off the same mailbox, and the events that wake a sync.
// The periodic tick is far away, so a mail arrives only through a poll, watch or wake of the test.

import { describe, expect, test } from "bun:test";
import {
  configuredPiiSubjectKms,
  encryptPiiJsonValueForSubject,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createDistributedLock,
  type DistributedLock,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { updateRows, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  emitWatchError,
  failNextFetchWith,
  fetchCountOf,
  isWatching,
  watchedTrustedAuthservIdOf,
} from "../../inbound-provider-inmemory/index.ts";
import {
  InboundAuthError,
  InboundCredentialNotStoredError,
  InboundCursorInvalidError,
  InboundMailFoundationHandlers,
  InboundRateLimitError,
  mailAccountsProjectionTable,
  registerMailAccountWakeListener,
} from "../index.ts";
import { INBOUND_RAW_MIME_MAX_BYTES } from "../normalize-inbound-message.ts";
import {
  isIngest,
  type MailWrite,
  mailAdmin,
  mailbox,
  mailProviderFeature,
  mailStackForSuite,
  type SupervisorOverrides,
  syncedMailbox,
} from "./mail-stage.ts";

const fetches = new Map<string, number>();
const watches = new Map<string, number>();
const fetchGates = new Map<string, Promise<void>>();
const count = (counter: Map<string, number>, accountId: string) =>
  counter.set(accountId, (counter.get(accountId) ?? 0) + 1);

const probeProvider = mailProviderFeature("probe", {
  fetch: async (_ctx, { id }) => {
    count(fetches, id);
    await fetchGates.get(id);
    return { messages: [], nextCursor: { offset: 0 }, hasMore: false };
  },
  watch: async (_ctx, { id }) => {
    count(watches, id);
    return async () => {};
  },
});

const mail = mailStackForSuite({ features: [probeProvider] });

const waitForWatching = (accountId: string, watching = true) =>
  waitFor(() => expect(isWatching(accountId)).toBe(watching));

/** A connected mailbox whose watch is live in a started supervisor. */
async function watchedMailbox(overrides?: SupervisorOverrides) {
  const admin = mailAdmin();
  const accountId = await mail.connect(admin);
  const supervisor = mail.supervisor(overrides);
  await supervisor.start();
  await waitForWatching(accountId);
  return { admin, accountId, supervisor };
}

/** A lock on which every key is free, except for what `acquire` decides. */
const lockWith = (acquire: (key: string) => string | null | undefined): DistributedLock => ({
  acquire: async (key) => {
    const token = acquire(key);
    return token === undefined ? `free-${key}` : token;
  },
  renew: async () => true,
  release: async () => true,
});

describe("poll", () => {
  test("imports every mail once and keeps the cursor in the tenant of the mailbox", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);
    await mail.seed(accountId, "poll-1");
    await mail.seed(accountId, "poll-2");
    const supervisor = mail.supervisor();
    await supervisor.pollOnce();
    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox("poll-1", "poll-2"));
    const [cursor] = await mail.rowsOf(accountId).cursors();
    expect(cursor?.["tenantId"]).toBe(admin.tenantId);
  });

  test.each([
    // A JSON-typed ciphertext decrypts to a number, not text.
    ["does not decrypt to text", 42, "address"],
    // A valid envelope of another field fails the check of what it is bound to.
    ["fails to decrypt", "broken@example.com", "displayName"],
  ])(
    "an account whose address %s is logged and skipped, others still poll",
    async (_name, value, field) => {
      const admin = mailAdmin();
      const brokenId = await mail.connect(admin);
      const healthyId = await mail.connect(mailAdmin());
      const kms = configuredPiiSubjectKms();
      if (!kms) throw new Error("pii kms not configured");
      const address = await encryptPiiJsonValueForSubject(
        kms,
        { kind: "tenant", tenantId: admin.tenantId },
        value,
        { requestId: "watch-supervisor-test" },
        field,
      );
      await updateRows(
        mail.stack.db,
        mailAccountsProjectionTable,
        { address },
        { id: brokenId },
        {
          projectionOnly:
            "corrupts the address ciphertext on the projection to exercise the skip path",
        },
      );
      await mail.seed(healthyId, "healthy");
      const lines: string[] = [];
      await mail.supervisor({ log: (line) => lines.push(line) }).pollOnce();
      expect(await mail.mailboxOf(healthyId)).toEqual(syncedMailbox("healthy"));
      expect(lines.join()).toContain(brokenId);
    },
  );

  test.each([
    ["rejected credentials stop the mailbox", new InboundAuthError("rejected"), "auth_error"],
    ["a rate limit leaves it active", new InboundRateLimitError("slow down", 30_000), "active"],
  ])("%s", async (_name, failure, status) => {
    const accountId = await mail.connect(mailAdmin());
    failNextFetchWith(accountId, failure);
    await mail.supervisor().pollOnce();
    expect((await mail.accountRow(accountId))["status"]).toBe(status);
  });

  test("an invalid cursor is reset: the mailbox stays active and gets no mail twice", async () => {
    const accountId = await mail.connect(mailAdmin());
    const supervisor = mail.supervisor();
    await mail.seed(accountId, "cursor-1");
    await supervisor.pollOnce();
    failNextFetchWith(accountId, new InboundCursorInvalidError("uidValidity changed"));
    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toMatchObject({
      status: "active",
      messages: ["cursor-1"],
    });
    await mail.seed(accountId, "cursor-2");
    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox("cursor-1", "cursor-2"));
  });

  test("the app's storeBody hook gets every original except one that is too large", async () => {
    const accountId = await mail.connect(mailAdmin());
    await mail.seed(accountId, "fits", { rawMime: new TextEncoder().encode("raw-mime-bytes") });
    const rawMime = new Uint8Array(INBOUND_RAW_MIME_MAX_BYTES + 1);
    await mail.seed(accountId, "too-large", { rawMime });
    const stored: string[] = [];
    const supervisor = mail.supervisor({
      storeBody: async (_account, { providerMessageId }) => {
        stored.push(providerMessageId);
        return `body-ref:${providerMessageId}`;
      },
    });
    await supervisor.pollOnce();
    expect(stored).toEqual(["fits"]);
  });
});

describe("watch", () => {
  test("a pushed mail is imported at once, stop ends the watch", async () => {
    const { accountId, supervisor } = await watchedMailbox();
    await mail.seed(accountId, "pushed", { subject: "via watch" });
    await waitFor(async () => {
      expect((await mail.mailboxOf(accountId)).messages).toEqual(["pushed"]);
    });
    await supervisor.stop();
    expect(isWatching(accountId)).toBe(false);
  });

  test("a second start keeps the watch, a disconnect ends it on the next poll", async () => {
    const { admin, accountId, supervisor } = await watchedMailbox();
    await supervisor.start();
    expect(isWatching(accountId)).toBe(true);
    const { disconnectAccount } = InboundMailFoundationHandlers;
    await mail.stack.http.writeOk(disconnectAccount, { accountId, reason: "test" }, admin);
    await supervisor.pollOnce();
    expect(isWatching(accountId)).toBe(false);
  });

  // A running watch keeps the account it was started with; without a restart, the mails it pushes
  // would still be checked against the old mail server.
  test("a changed trusted authserv-id restarts the watch on the next poll", async () => {
    const { admin, accountId, supervisor } = await watchedMailbox();
    expect(watchedTrustedAuthservIdOf(accountId)).toBeNull();
    const { setTrustedAuthservId } = InboundMailFoundationHandlers;
    const trusted = { accountId, trustedAuthservId: "mx.tenant.example" };
    await mail.stack.http.writeOk(setTrustedAuthservId, trusted, admin);
    await supervisor.pollOnce();
    await waitFor(() => {
      expect(watchedTrustedAuthservIdOf(accountId)).toBe("mx.tenant.example");
    });
  });

  test("rejected credentials end the watch and stop the mailbox", async () => {
    const { accountId } = await watchedMailbox();
    await waitFor(async () => {
      expect((await mail.accountRow(accountId))["watchState"]).toBe("watching");
    });
    emitWatchError(accountId, new InboundAuthError("token revoked"));
    await waitFor(async () => {
      expect(isWatching(accountId)).toBe(false);
      expect((await mail.accountRow(accountId))["status"]).toBe("auth_error");
    });
  });

  test("a dropped connection is watched again, the mailbox stays active", async () => {
    const { accountId } = await watchedMailbox();
    // The control itself ends the watch, so watching again means the supervisor re-armed it.
    emitWatchError(accountId, new Error("socket dropped"));
    await waitForWatching(accountId);
    const { status, watchState } = await mail.accountRow(accountId);
    expect(status).toBe("active");
    expect(String(watchState)).toMatch(/^(watching|backoff:)/);
  });

  test("a pushed mail whose ingest fails comes in with the next poll", async () => {
    let ingests = 0;
    const { accountId, supervisor } = await watchedMailbox({
      wrapWrite: (write) => async (args) => {
        if (isIngest(args)) ingests += 1;
        return isIngest(args) && ingests === 1
          ? { isSuccess: false, error: { code: "simulated" } }
          : write(args);
      },
    });
    // Else the catch-up poll after the watch start races the seeded mail.
    await supervisor.syncAccountNow(accountId);
    await mail.seed(accountId, "retried");
    expect((await mail.mailboxOf(accountId)).messages).toEqual([]);
    await supervisor.pollOnce();
    expect((await mail.mailboxOf(accountId)).messages).toEqual(["retried"]);
  });

  test("ticks during a sync start one watch, a catch-up poll follows the sync", async () => {
    const accountId = await mail.connect(mailAdmin(), { provider: "probe" });
    const gate = Promise.withResolvers<void>();
    fetchGates.set(accountId, gate.promise);
    const supervisor = mail.supervisor();
    const startup = supervisor.start();
    const calls = () => [fetches.get(accountId), watches.get(accountId)];
    try {
      await waitFor(() => expect(calls()).toStrictEqual([1, undefined]));
      await supervisor.pollOnce();
      await supervisor.pollOnce();
      expect(calls()).toStrictEqual([1, 1]);
    } finally {
      gate.resolve();
      await startup;
    }
    await waitFor(() => expect(calls()).toStrictEqual([2, 1]));
  });
});

describe("several workers", () => {
  // Only pushed mails count: every worker polls every mailbox, whoever holds the watch lease.
  const isPushed = (args: MailWrite) =>
    isIngest(args) && (args.payload as { providerCursor?: string }).providerCursor === "watch";

  /** A watches the mailbox; B is not started yet. */
  const twoWorkers = async (watchLeaseTtlSeconds: number) => {
    const leasePrefix = `test-watch-lease-${crypto.randomUUID()}:`;
    const lock = createDistributedLock(mail.stack.redis.redis, leasePrefix);
    const pushed = { a: 0, b: 0 };
    const workerOf = (name: "a" | "b"): SupervisorOverrides => ({
      lock,
      watchLeaseTtlSeconds,
      wrapWrite: (write) => (args) => {
        if (isPushed(args)) pushed[name] += 1;
        return write(args);
      },
    });
    const { accountId, supervisor: a } = await watchedMailbox(workerOf("a"));
    const b = mail.supervisor(workerOf("b"));
    const push = async (id: string, expected: typeof pushed) => {
      await mail.seed(accountId, id);
      await waitFor(() => expect(pushed).toEqual(expected));
    };
    return { accountId, lock, leaseKey: `${leasePrefix}${accountId}`, a, b, push };
  };

  test("one of them watches a mailbox, the other takes over after its stop", async () => {
    const { accountId, a, b, push } = await twoWorkers(5);
    await b.start();
    await push("from-a", { a: 1, b: 0 });
    await a.stop();
    expect(isWatching(accountId)).toBe(false);
    await b.pollOnce();
    await waitForWatching(accountId);
    await push("from-b", { a: 1, b: 1 });
  });

  test("the watching worker renews its lease, so the other cannot claim it", async () => {
    const { accountId, lock, leaseKey, b, push } = await twoWorkers(1);
    // Every renewal lifts the remaining time. Three of them span more than the lease of one
    // second, so without renewals the key would expire before the count is reached.
    let previous = -1;
    let renewals = 0;
    await waitFor(
      async () => {
        const remaining = await mail.stack.redis.redis.pttl(leaseKey);
        if (previous >= 0 && remaining > previous) renewals += 1;
        previous = remaining;
        expect(renewals).toBeGreaterThanOrEqual(3);
      },
      { delays: Array.from({ length: 80 }, () => 50) },
    );
    expect(await lock.acquire(accountId, { ttlSeconds: 1 })).toBeNull();
    await b.start();
    expect(isWatching(accountId)).toBe(true);
    await push("renewed", { a: 1, b: 0 });
  });

  test("a worker that lost its lease stops watching, the other takes over", async () => {
    const { accountId, leaseKey, b, push } = await twoWorkers(1);
    await b.start();
    await mail.stack.redis.redis.del(leaseKey);
    await waitForWatching(accountId, false);
    await b.pollOnce();
    await waitForWatching(accountId);
    await push("lost", { a: 0, b: 1 });
  });

  test("a tick polls once for all, an explicit poll and a restart still poll", async () => {
    const accountId = await mail.connect(mailAdmin());
    const redisLock = createDistributedLock(mail.stack.redis.redis, "test-poll-lease:");
    const lock: DistributedLock = {
      // No watch for this mailbox: its catch-up fetch would blur the count.
      acquire: async (key, options) => (key === accountId ? null : redisLock.acquire(key, options)),
      release: redisLock.release,
      renew: redisLock.renew,
    };
    const [first, second, restarted] = [{ lock }, { lock }, { lock }].map(mail.supervisor);
    await first?.start();
    expect(fetchCountOf(accountId)).toBe(1);
    await second?.start();
    expect(fetchCountOf(accountId)).toBe(1);
    await second?.pollOnce();
    expect(fetchCountOf(accountId)).toBe(2);
    await first?.stop();
    await restarted?.start();
    expect(fetchCountOf(accountId)).toBe(3);
  });

  test("a lock outage still polls", async () => {
    const accountId = await mail.connect(mailAdmin());
    const lock = lockWith((key) => {
      if (key === `${accountId}:poll`) throw new Error("redis unavailable");
      return key === accountId ? null : undefined;
    });
    await mail.supervisor({ lock }).start();
    expect(fetchCountOf(accountId)).toBe(1);
  });

  test("a lock that throws once delays the watch to the next tick, on one lease", async () => {
    const accountId = await mail.connect(mailAdmin(), { provider: "probe" });
    let acquires = 0;
    const lock = lockWith((key) => {
      if (key !== accountId) return undefined;
      acquires += 1;
      if (acquires === 1) throw new Error("redis unavailable");
      return `token-${acquires}`;
    });
    const supervisor = mail.supervisor({ lock });
    await supervisor.start();
    expect(watches.get(accountId)).toBeUndefined();
    await supervisor.pollOnce();
    await supervisor.pollOnce();
    expect(watches.get(accountId)).toBe(1);
    const acquiresUntilWatch = acquires;
    expect(acquiresUntilWatch).toBeGreaterThanOrEqual(2);
    await supervisor.pollOnce();
    expect(acquires).toBe(acquiresUntilWatch);
  });
});

describe("wake", () => {
  const drain = () => mail.stack.eventDispatcher?.runOnce();
  const waitForImport = (accountId: string, ...messages: readonly string[]) =>
    waitFor(async () => {
      await drain();
      expect((await mail.mailboxOf(accountId)).messages).toEqual(messages);
    });

  test("connecting a mailbox syncs it without a poll", async () => {
    await mail.supervisor().start();
    const accountId = await mail.connect(mailAdmin());
    await mail.seed(accountId, "connected", { text: "hi" });
    await waitForImport(accountId, "connected");
  });

  test("reactivating a mailbox syncs the mail that arrived meanwhile", async () => {
    const admin = mailAdmin();
    await mail.supervisor().start();
    const accountId = await mail.connect(admin);
    await mail.disconnect(admin, accountId);
    await mail.seed(accountId, "meanwhile", { text: "later" });
    await drain();
    expect((await mail.mailboxOf(accountId)).messages).toEqual([]);

    await mail.storeCredential(admin, accountId);
    expect((await mail.reactivate(admin, accountId)).status).toBe(200);
    await waitForImport(accountId, "meanwhile");
  });

  test("a woken sync without a credential sets no status, a regular poll does", async () => {
    const accountId = await mail.connect(mailAdmin());
    const supervisor = mail.supervisor();
    failNextFetchWith(accountId, new InboundCredentialNotStoredError("no refresh token stored"));
    await supervisor.syncAccountNow(accountId);
    expect(await mail.mailboxOf(accountId)).toEqual(mailbox());
    failNextFetchWith(accountId, new InboundCredentialNotStoredError("no refresh token stored"));
    await supervisor.pollOnce();
    expect((await mail.accountRow(accountId))["status"]).toBe("auth_error");
  });

  test("the supervisor's own bookkeeping wakes nothing, an admin's edit does", async () => {
    const admin = mailAdmin();
    const wakes: string[] = [];
    const unregister = registerMailAccountWakeListener((_tenantId, id) => {
      wakes.push(id);
    });
    try {
      const accountId = await mail.connect(admin);
      const wakesOfAccount = () => wakes.filter((id) => id === accountId).length;
      const waitForWakes = (expected: number) =>
        waitFor(async () => {
          await drain();
          expect(wakesOfAccount()).toBe(expected);
        });
      await waitForWakes(1);
      const watchState = "watching";
      await mail.updateAsSystem(admin, { accountId, watchState, reason: "watch_supervisor" });
      const { updateAccount } = InboundMailFoundationHandlers;
      await mail.stack.http.writeOk(updateAccount, { accountId, displayName: "Renamed" }, admin);
      await waitForWakes(2);
      // Both events are consumed once the dispatcher is idle.
      await waitFor(async () => expect((await drain())?.processed).toBe(0));
      expect(wakesOfAccount()).toBe(2);
    } finally {
      unregister();
    }
  });
});
