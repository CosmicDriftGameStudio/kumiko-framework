import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createMessageIngester } from "../supervisor-ingest.ts";
import type { SyncableAccount } from "../syncable-accounts.ts";
import type { InboundMailProviderPlugin } from "../types.ts";
import { createWatcherLifecycle } from "../watcher-lifecycle.ts";

type WatchHandlers = Parameters<NonNullable<InboundMailProviderPlugin["watch"]>>[2];

const stack = setupTestStackForSuite(() => ({ features: [] }));

const account: SyncableAccount = {
  id: "account-1",
  tenantId: "tenant-1",
  provider: "imap",
  authMethod: "password",
  ownerUserId: null,
  address: "a@example.com",
  displayName: "A",
  status: "active",
  watchState: "idle",
  lastError: null,
};

describe("watcher lifecycle :: failing error handling", () => {
  test("logs the failures and still restarts the watcher", async () => {
    const logs: string[] = [];
    const log = (line: string) => logs.push(line);
    const restarted = Promise.withResolvers<void>();
    const connections: WatchHandlers[] = [];
    const plugin: InboundMailProviderPlugin = {
      verify: async () => {},
      fetch: async () => {
        throw new Error("not polled in this test");
      },
      watch: async (_ctx, _account, handlers) => {
        connections.push(handlers);
        if (connections.length === 2) restarted.resolve();
        return async () => {};
      },
    };
    const dispatchWrite = async () => ({ isSuccess: true });
    const lifecycle = createWatcherLifecycle({
      supervisorDeps: {
        providerCtx: {},
        db: stack.db,
        dispatchWrite,
        lock: {
          acquire: async () => "token",
          release: async () => true,
          renew: async () => true,
        },
        watchBackoffInitialMs: 1,
      },
      providerCtx: {},
      ingester: createMessageIngester({ db: stack.db, dispatchWrite, log }),
      resolveAccessToken: async () => undefined,
      handleSyncError: async () => {
        throw new Error("health write failed");
      },
      markAccount: async () => {
        throw new Error("account write failed");
      },
      scheduleCatchUp: () => {},
      isRunning: () => true,
      log,
    });

    await lifecycle.ensureWatcher(account, plugin);
    connections[0]?.onError(new Error("connection dropped"));
    await restarted.promise;
    await lifecycle.stopWatcher(account.id);

    expect(logs.join("\n")).toContain("error handling for account account-1 failed");
    expect(logs.join("\n")).toContain("markAccount(backoff)");
  });
});
