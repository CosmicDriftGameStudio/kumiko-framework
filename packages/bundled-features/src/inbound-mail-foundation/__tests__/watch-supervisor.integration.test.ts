// Watch-supervisor integration — drives createInboundMailSupervisor against
// a real setupTestStack + inbound-provider-inmemory (fetch/watch/error
// injection). Proves poll ingest, IDLE watch push, auth_error quarantine,
// and cursor-invalid resync — not existence checks.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  configuredPiiSubjectKms,
  configurePiiSubjectKms,
  encryptPiiJsonValueForSubject,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import type { DbConnection, EntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  createDistributedLock,
  type DistributedLock,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  updateRows,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import {
  emitWatchError,
  failNextFetchWith,
  fetchCountOf,
  isWatching,
  resetInboundInMemory,
  seedInboundMessage,
} from "../../inbound-provider-inmemory/feature.ts";
import { createInboundProviderInMemoryFeature } from "../../inbound-provider-inmemory/index.ts";
import {
  createInboundMailFoundationFeature,
  createInboundMailSupervisor,
  InboundAuthError,
  InboundCursorInvalidError,
  InboundMailAccountStatuses,
  InboundMailFoundationHandlers,
  InboundRateLimitError,
  inboundMessagesProjectionTable,
  mailAccountsProjectionTable,
  type RawInboundMessage,
  syncCursorTable,
} from "../index.ts";
import { INBOUND_RAW_MIME_MAX_BYTES } from "../normalize-inbound-message.ts";

let stack: TestStack;
let db: DbConnection;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      ...tenantLifecycleFeatures(),
      createInboundMailFoundationFeature(),
      createInboundProviderInMemoryFeature(),
    ],
  });
  db = stack.db;
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(() => {
  resetInboundInMemory();
});

afterEach(() => {
  resetInboundInMemory();
});

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

function rawMsg(
  overrides: Partial<RawInboundMessage> & { providerMessageId: string },
): RawInboundMessage {
  return {
    messageIdHeader: `${overrides.providerMessageId}@example.com`,
    providerThreadId: null,
    references: [],
    from: "sender@example.com",
    to: ["inbox@tenant.example"],
    cc: [],
    subject: `Subject ${overrides.providerMessageId}`,
    snippet: "snippet",
    receivedAtIso: "2026-07-15T10:00:00Z",
    rawMime: null,
    scope: "inbox",
    ...overrides,
  };
}

async function connectSharedAccount(admin: ReturnType<typeof adminFor>): Promise<string> {
  const result = (await stack.http.writeOk(
    InboundMailFoundationHandlers.connectAccount,
    {
      provider: "inmemory",
      authMethod: "password",
      displayName: "Team-Inbox",
      address: "inbox@tenant.example",
      scope: "shared",
    },
    admin,
  )) as { accountId: string };
  return result.accountId;
}

type SupervisorOptions = Parameters<typeof createInboundMailSupervisor>[0];
type Supervisor = ReturnType<typeof createInboundMailSupervisor>;

const systemWrite: SupervisorOptions["dispatchWrite"] = ({ handlerQn, payload, tenantId }) =>
  stack.dispatcher.write(
    handlerQn,
    payload,
    createSystemUser(tenantId as TenantId, [ROLES.SystemAdmin]),
  );

// The periodic tick is far away, so only explicit pollOnce / watch push ingest.
function supervisorWith(overrides: Partial<SupervisorOptions> = {}): Supervisor {
  return createInboundMailSupervisor({
    lock: createDistributedLock(stack.redis.redis, "test-watch-lease:"),
    providerCtx: { registry: stack.registry },
    db: stack.unscopedDb,
    dispatchWrite: systemWrite,
    pollIntervalMs: 60_000,
    ...overrides,
  });
}

const createSupervisor = (overrides: Partial<SupervisorOptions> = {}) =>
  supervisorWith({ watchBackoffInitialMs: 50, watchBackoffMaxMs: 200, ...overrides });

async function thenStop(supervisors: readonly Supervisor[], body: () => Promise<void>) {
  try {
    await body();
  } finally {
    for (const supervisor of supervisors) await supervisor.stop();
  }
}

const waitForWatching = (accountId: string, watching = true) =>
  waitFor(() => {
    expect(isWatching(accountId)).toBe(watching);
  });

const messagesOf = (accountId: string) =>
  selectMany(db, inboundMessagesProjectionTable, { accountId });
const messageIdsOf = async (accountId: string) =>
  (await messagesOf(accountId)).map((r) => r["messageIdHeader"]).sort();
const accountRows = (id: string) => selectMany(db, mailAccountsProjectionTable, { id });

const seed = (
  accountId: string,
  providerMessageId: string,
  extra: Partial<RawInboundMessage> = {},
) => seedInboundMessage(accountId, rawMsg({ providerMessageId, ...extra }));

describe("watch-supervisor — poll reconciliation", () => {
  test("pollOnce fetches seeded messages and persists them via ingest-message", async () => {
    const accountId = await connectSharedAccount(adminFor(4101));
    await seed(accountId, "poll-uid-1");
    await seed(accountId, "poll-uid-2");

    await createSupervisor().pollOnce();

    expect(await messageIdsOf(accountId)).toEqual([
      "poll-uid-1@example.com",
      "poll-uid-2@example.com",
    ]);
  });

  test("second pollOnce is idempotent: one row per providerMessageId", async () => {
    const accountId = await connectSharedAccount(adminFor(4102));
    await seed(accountId, "poll-dedup-1");

    const supervisor = createSupervisor();
    await supervisor.pollOnce();
    await supervisor.pollOnce();

    expect(await messagesOf(accountId)).toHaveLength(1);
  });
});

describe("watch-supervisor — undecryptable account", () => {
  test.each<[string, number, number, number | string, string, string]>([
    // A JSON-typed ciphertext decrypts to a number, not text.
    ["whose address does not decrypt to text", 4131, 4132, 42, "address", "healthy-1"],
    // Valid envelope bound to another field: decrypting it as "address" fails the AAD check.
    [
      "whose ciphertext fails to decrypt",
      4141,
      4142,
      "broken@example.com",
      "displayName",
      "healthy-2",
    ],
  ])(
    "an account %s is logged and skipped; others still poll",
    async (_name, brokenTenant, healthyTenant, value, field, messageId) => {
      const brokenAccountId = await connectSharedAccount(adminFor(brokenTenant));
      const healthyAccountId = await connectSharedAccount(adminFor(healthyTenant));
      const kms = configuredPiiSubjectKms();
      if (!kms) throw new Error("pii kms not configured");
      const ciphertext = await encryptPiiJsonValueForSubject(
        kms,
        { kind: "tenant", tenantId: testTenantId(brokenTenant) },
        value,
        { requestId: "watch-supervisor-test" },
        field,
      );
      await updateRows(
        db,
        mailAccountsProjectionTable,
        { address: ciphertext },
        { id: brokenAccountId },
        {
          projectionOnly:
            "corrupts the address ciphertext on the projection to exercise the skip path",
        },
      );
      await seed(healthyAccountId, messageId);
      const lines: string[] = [];

      await supervisorWith({ log: (line) => lines.push(line) }).pollOnce();

      expect(await messagesOf(healthyAccountId)).toHaveLength(1);
      expect(lines.some((line) => line.includes(brokenAccountId))).toBe(true);
    },
  );
});

describe("watch-supervisor — IDLE watch path", () => {
  test("start() arms watch; seedInboundMessage pushes and ingest lands a row", async () => {
    const accountId = await connectSharedAccount(adminFor(4103));
    const supervisor = createSupervisor();
    await thenStop([supervisor], async () => {
      await supervisor.start();
      await waitForWatching(accountId);

      await seed(accountId, "watch-uid-1", { subject: "via watch" });

      await waitFor(async () => {
        expect(await messagesOf(accountId)).toHaveLength(1);
      });
      expect(await messageIdsOf(accountId)).toEqual(["watch-uid-1@example.com"]);
    });
    expect(isWatching(accountId)).toBe(false);
  });
});

describe("watch-supervisor — error semantics", () => {
  test.each<[string, number, Error, string]>([
    [
      "InboundAuthError on fetch marks the account auth_error",
      4104,
      new InboundAuthError("credentials rejected"),
      InboundMailAccountStatuses.authError,
    ],
    [
      "InboundRateLimitError on fetch keeps the account active for the next tick",
      4107,
      new InboundRateLimitError("slow down", 30_000),
      InboundMailAccountStatuses.active,
    ],
  ])("%s", async (_name, tenant, error, status) => {
    const accountId = await connectSharedAccount(adminFor(tenant));
    failNextFetchWith(accountId, error);

    await createSupervisor().pollOnce();

    const accounts = await accountRows(accountId);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.["status"]).toBe(status);
  });

  test("InboundAuthError on live watch stops the watcher and marks auth_error", async () => {
    const accountId = await connectSharedAccount(adminFor(4106));
    const supervisor = createSupervisor();
    await thenStop([supervisor], async () => {
      await supervisor.start();
      await waitFor(async () => {
        expect(isWatching(accountId)).toBe(true);
        expect((await accountRows(accountId))[0]?.["watchState"]).toBe("watching");
      });

      emitWatchError(accountId, new InboundAuthError("token revoked"));

      await waitFor(async () => {
        expect(isWatching(accountId)).toBe(false);
        const [account] = await accountRows(accountId);
        expect(account?.["status"]).toBe(InboundMailAccountStatuses.authError);
      });
    });
  });

  test("poll persists the sync cursor with the account's tenantId", async () => {
    const admin = adminFor(4121);
    const accountId = await connectSharedAccount(admin);
    await seed(accountId, "cursor-persist-1");

    await createSupervisor().pollOnce();

    const cursors = await selectMany(db, syncCursorTable as EntityTableMeta, { accountId });
    expect(cursors).toHaveLength(1);
    expect(cursors[0]?.["tenantId"]).toBe(admin.tenantId);
  });

  test("InboundCursorInvalidError resets the cursor; a later poll still ingests", async () => {
    const accountId = await connectSharedAccount(adminFor(4105));
    await seed(accountId, "cursor-ok-1");

    const supervisor = createSupervisor();
    await supervisor.pollOnce();
    expect(await messagesOf(accountId)).toHaveLength(1);

    failNextFetchWith(accountId, new InboundCursorInvalidError("uidValidity changed"));
    await supervisor.pollOnce();

    // Cursor invalid is no auth failure: the account stays active.
    expect((await accountRows(accountId))[0]?.["status"]).toBe(InboundMailAccountStatuses.active);

    await seed(accountId, "cursor-ok-2");
    await supervisor.pollOnce();

    expect(await messageIdsOf(accountId)).toEqual([
      "cursor-ok-1@example.com",
      "cursor-ok-2@example.com",
    ]);
  });
});

describe("watch-supervisor — watch restart + ingest resilience", () => {
  test("transient watch error schedules backoff restart and re-arms watch", async () => {
    const accountId = await connectSharedAccount(adminFor(4108));
    const supervisor = createSupervisor();
    await thenStop([supervisor], async () => {
      await supervisor.start();
      await waitForWatching(accountId);

      emitWatchError(accountId, new Error("socket dropped"));
      // No assertion in between: emitWatchError itself flips isWatching to false (test
      // helper bookkeeping), and `backoff:` is not reliably observable before the re-arm.
      await waitForWatching(accountId);

      const [account] = await accountRows(accountId);
      expect(account?.["status"]).toBe(InboundMailAccountStatuses.active);
      expect(String(account?.["watchState"])).toMatch(/^(watching|backoff:)/);
    });
  });

  test("watch-ingest failure is logged; poll reconciliation still ingests", async () => {
    const accountId = await connectSharedAccount(adminFor(4109));
    let ingestCalls = 0;
    const supervisor = createSupervisor({
      dispatchWrite: (args) => {
        if (args.handlerQn === InboundMailFoundationHandlers.ingestMessage) {
          ingestCalls += 1;
          if (ingestCalls === 1) {
            return Promise.resolve({ isSuccess: false, error: { code: "simulated" } });
          }
        }
        return systemWrite(args);
      },
    });
    await thenStop([supervisor], async () => {
      await supervisor.start();
      await waitForWatching(accountId);
      // Else the catch-up poll after watch start races the seeded mail and pollOnce joins it.
      await supervisor.syncAccountNow(accountId);

      await seed(accountId, "watch-ingest-fail-1", { subject: "via watch" });
      await supervisor.pollOnce();

      expect(await messageIdsOf(accountId)).toContain("watch-ingest-fail-1@example.com");
    });
  });

  test.each<[string, number, string, Uint8Array, string[]]>([
    [
      "persists raw MIME references on poll ingest",
      4110,
      "body-store-1",
      new TextEncoder().encode("raw-mime-bytes"),
      ["body-store-1"],
    ],
    [
      "is not called for an original that normalization drops as too large",
      4113,
      "body-store-too-large",
      new Uint8Array(INBOUND_RAW_MIME_MAX_BYTES + 1),
      [],
    ],
  ])("storeBody hook %s", async (_name, tenant, messageId, rawMime, expected) => {
    const accountId = await connectSharedAccount(adminFor(tenant));
    const stored: string[] = [];
    const supervisor = supervisorWith({
      storeBody: async (_account, msg) => {
        stored.push(msg.providerMessageId);
        return `body-ref:${msg.providerMessageId}`;
      },
    });
    await seed(accountId, messageId, { rawMime });
    await supervisor.pollOnce();
    expect(stored).toEqual(expected);
  });

  test("disconnecting an account tears down its watcher on the next pollOnce", async () => {
    const admin = adminFor(4111);
    const accountId = await connectSharedAccount(admin);
    const supervisor = createSupervisor();
    await thenStop([supervisor], async () => {
      await supervisor.start();
      await waitForWatching(accountId);

      await stack.http.writeOk(
        InboundMailFoundationHandlers.disconnectAccount,
        { accountId, reason: "test" },
        admin,
      );
      await supervisor.pollOnce();

      expect(isWatching(accountId)).toBe(false);
    });
  });

  test("start() is idempotent — second start keeps the watcher armed", async () => {
    const accountId = await connectSharedAccount(adminFor(4112));
    const supervisor = createSupervisor();
    await thenStop([supervisor], async () => {
      await supervisor.start();
      await waitForWatching(accountId);
      await supervisor.start();
      expect(isWatching(accountId)).toBe(true);
    });
  });
});

describe("watch-supervisor — multi-worker watch coordination", () => {
  // Counts only watch-path ingests: every worker polls every account, which would
  // inflate the count regardless of who holds the watch lease.
  function watchCountingWorker(lock: DistributedLock, watchLeaseTtlSeconds: number) {
    let count = 0;
    const supervisor = supervisorWith({
      lock,
      watchLeaseTtlSeconds,
      dispatchWrite: (args) => {
        if (args.handlerQn === InboundMailFoundationHandlers.ingestMessage) {
          const cursor = (args.payload as { providerCursor?: string }).providerCursor;
          if (cursor === "watch") count += 1;
        }
        return systemWrite(args);
      },
    });
    return { supervisor, watchIngestCount: () => count };
  }

  // A holds the lease; B is started too (it polls) but must not claim it.
  async function twoWorkers(tenant: number, leasePrefix: string, ttlSeconds: number) {
    const accountId = await connectSharedAccount(adminFor(tenant));
    const lock = createDistributedLock(stack.redis.redis, leasePrefix);
    const a = watchCountingWorker(lock, ttlSeconds);
    const b = watchCountingWorker(lock, ttlSeconds);
    return { accountId, lock, a, b, both: [a.supervisor, b.supervisor] };
  }

  test("only one supervisor holds the watch lease; the peer takes over after stop()", async () => {
    const { accountId, a, b, both } = await twoWorkers(4200, "test-watch-lease:", 5);
    await thenStop(both, async () => {
      await a.supervisor.start();
      await waitForWatching(accountId);
      await b.supervisor.start();

      await seed(accountId, "mw-1");
      await waitFor(() => {
        expect(a.watchIngestCount()).toBe(1);
      });
      expect(b.watchIngestCount()).toBe(0);

      await a.supervisor.stop();
      expect(isWatching(accountId)).toBe(false);

      await b.supervisor.pollOnce();
      await waitForWatching(accountId);

      await seed(accountId, "mw-2");
      await waitFor(() => {
        expect(b.watchIngestCount()).toBe(1);
      });
      expect(a.watchIngestCount()).toBe(1);
    });
  });

  test("the holder renews its lease past the TTL — the peer still can't claim it", async () => {
    const leasePrefix = "test-watch-lease-renew:";
    const { accountId, lock, a, b, both } = await twoWorkers(4201, leasePrefix, 1);
    await thenStop(both, async () => {
      await a.supervisor.start();
      await waitForWatching(accountId);

      // Each heartbeat renew resets the PTTL upward. Three resets span more than the
      // 1s TTL, so a dead heartbeat would let the key expire before the count is reached.
      let previousPttlMs = -1;
      let observedRenewals = 0;
      await waitFor(
        async () => {
          const pttlMs = await stack.redis.redis.pttl(`${leasePrefix}${accountId}`);
          if (previousPttlMs >= 0 && pttlMs > previousPttlMs) observedRenewals++;
          previousPttlMs = pttlMs;
          expect(observedRenewals).toBeGreaterThanOrEqual(3);
        },
        { delays: Array.from({ length: 80 }, () => 50) },
      );

      // Direct probe: the lease itself is still held, B's behaviour only infers it.
      expect(await lock.acquire(accountId, { ttlSeconds: 1 })).toBeNull();

      await b.supervisor.start();
      expect(isWatching(accountId)).toBe(true);

      await seed(accountId, "mw-renew-1");
      await waitFor(() => {
        expect(a.watchIngestCount()).toBe(1);
      });
      expect(b.watchIngestCount()).toBe(0);
    });
  });

  test("losing the lease (renew fails) tears down the watcher and lets the peer take over", async () => {
    const leasePrefix = "test-watch-lease-lost:";
    const { accountId, a, b, both } = await twoWorkers(4202, leasePrefix, 1);
    await thenStop(both, async () => {
      await a.supervisor.start();
      await waitForWatching(accountId);
      // Priming B's `running` state here mirrors the "peer takes over" test above.
      await b.supervisor.start();

      // The lease vanishes behind A's back (TTL lapse, operator flush): A's next
      // renew (every ttl/3) sees a token mismatch and must tear down its IDLE connection.
      await stack.redis.redis.del(`${leasePrefix}${accountId}`);
      await waitForWatching(accountId, false);

      await b.supervisor.pollOnce();
      await waitForWatching(accountId);

      await seed(accountId, "mw-lost-1");
      await waitFor(() => {
        expect(b.watchIngestCount()).toBe(1);
      });
      expect(a.watchIngestCount()).toBe(0);
    });
  });
});

describe("watch-supervisor — poll lease", () => {
  test("two workers poll a mailbox once per tick, an explicit poll and a restart still poll", async () => {
    const accountId = await connectSharedAccount(adminFor(4251));
    const redisLock = createDistributedLock(stack.redis.redis, "test-poll-lease:");
    const lock: DistributedLock = {
      // No watch lease for this mailbox: a watcher's catch-up fetch would blur the poll count.
      acquire: async (key, options) => (key === accountId ? null : redisLock.acquire(key, options)),
      release: (key, token) => redisLock.release(key, token),
      renew: (key, token, ttlSeconds) => redisLock.renew(key, token, ttlSeconds),
    };
    const supervisorA = supervisorWith({ lock });
    const supervisorB = supervisorWith({ lock });
    const supervisorC = supervisorWith({ lock });

    await thenStop([supervisorA, supervisorB, supervisorC], async () => {
      await supervisorA.start();
      expect(fetchCountOf(accountId)).toBe(1);

      await supervisorB.start();
      expect(fetchCountOf(accountId)).toBe(1);

      await supervisorB.pollOnce();
      expect(fetchCountOf(accountId)).toBe(2);

      await supervisorA.stop();
      await supervisorC.start();
      expect(fetchCountOf(accountId)).toBe(3);
    });
  });

  test("a lock outage still polls", async () => {
    const accountId = await connectSharedAccount(adminFor(4252));
    const lock: DistributedLock = {
      acquire: async (key) => {
        if (key === accountId) return null;
        if (key === `${accountId}:poll`) throw new Error("redis unavailable");
        return `foreign-${key}`;
      },
      release: async () => true,
      renew: async () => true,
    };
    const supervisor = supervisorWith({ lock });

    await thenStop([supervisor], async () => {
      await supervisor.start();
      expect(fetchCountOf(accountId)).toBe(1);
    });
  });
});
