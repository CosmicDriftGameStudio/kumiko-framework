// Push watchers of the mail sync supervisor: connect, restart with backoff, tear down.
//
// Only `plugin.watch()` holds a long-lived connection, and only one worker may hold it per
// account. `ensureWatcher` claims a TTL lease (`lock.acquire`) before connecting; a worker
// that fails to claim it leaves the account to its current holder, while the poll still
// covers it. The holder renews the lease via heartbeat (`lock.renew`, every ttl/3) for as
// long as the watcher state exists, including reconnect backoff, not only while the
// connection is open. Losing the claim (for example through a Redis outage or expired TTL)
// tears down the local watcher instead of racing a new holder.

import { describeError } from "./describe-error.ts";
import type { MessageIngester } from "./supervisor-ingest.ts";
import type { SyncableAccount } from "./syncable-accounts.ts";
import type { InboundMailContext, InboundMailProviderPlugin, MailAccountRecord } from "./types.ts";
import { createWatchLease } from "./watch-lease.ts";
import type { InboundMailSupervisorDeps, WatcherState } from "./watch-supervisor-types.ts";

const DEFAULT_WATCH_BACKOFF_INITIAL_MS = 5_000;
const DEFAULT_WATCH_BACKOFF_MAX_MS = 5 * 60 * 1000;
const DEFAULT_WATCH_LEASE_TTL_SECONDS = 90;

type WatchHandlers = Parameters<NonNullable<InboundMailProviderPlugin["watch"]>>[2];

export function createWatcherLifecycle(args: {
  readonly supervisorDeps: InboundMailSupervisorDeps;
  readonly providerCtx: InboundMailContext;
  readonly ingester: MessageIngester;
  readonly resolveAccessToken: (
    account: MailAccountRecord,
    plugin: InboundMailProviderPlugin,
  ) => Promise<string | undefined>;
  // Returns true when the account may keep running.
  readonly handleSyncError: (account: MailAccountRecord, err: unknown) => Promise<boolean>;
  readonly markAccount: (
    account: MailAccountRecord,
    fields: { watchState: string },
    reason: string,
  ) => Promise<void>;
  readonly scheduleCatchUp: (account: SyncableAccount, plugin: InboundMailProviderPlugin) => void;
  readonly isRunning: () => boolean;
  readonly log: (message: string) => void;
}) {
  const { supervisorDeps, providerCtx, ingester, log, isRunning, markAccount } = args;
  const backoffInitialMs = supervisorDeps.watchBackoffInitialMs ?? DEFAULT_WATCH_BACKOFF_INITIAL_MS;
  const backoffMaxMs = supervisorDeps.watchBackoffMaxMs ?? DEFAULT_WATCH_BACKOFF_MAX_MS;
  const leaseTtlSeconds = supervisorDeps.watchLeaseTtlSeconds ?? DEFAULT_WATCH_LEASE_TTL_SECONDS;
  const watchers = new Map<string, WatcherState>();
  const watchLease = createWatchLease({
    lock: supervisorDeps.lock,
    ttlSeconds: leaseTtlSeconds,
    // ttl/3 keeps at least two renewal attempts inside the TTL window before
    // it lapses. The 50ms floor only guards against a pathologically small
    // configured TTL — real deployments (default 90s) never hit it.
    renewIntervalMs: Math.max(50, Math.floor((leaseTtlSeconds * 1000) / 3)),
    watchers,
    isRunning,
    stopWatcher,
    log,
  });

  function newWatcherState(): WatcherState {
    return {
      stop: null,
      backoffMs: backoffInitialMs,
      restartTimer: null,
      generation: 0,
      lockToken: null,
      renewTimer: null,
      renewFailures: 0,
      starting: false,
      trustedAuthservId: null,
    };
  }

  function watchHandlers(
    account: SyncableAccount,
    restartAfter: (err: unknown) => void,
  ): WatchHandlers {
    return {
      onMessages: async (msgs, rejected = []) => {
        try {
          await ingester.ingestBatch(account, msgs, rejected, "watch");
        } catch (err) {
          // An ingest failure must not kill the watcher: the next poll
          // tick fetches the messages again and dedup keeps it idempotent.
          log(`inbound-mail: watch-ingest for account ${account.id} failed: ${describeError(err)}`);
        }
      },
      onError: (err) => {
        void args
          .handleSyncError(account, err)
          .catch((handlingErr) => {
            log(
              `inbound-mail: error handling for account ${account.id} failed: ${describeError(handlingErr)}`,
            );
            return true;
          })
          // On auth_error stopWatcher already bumped the generation, so
          // the restart is a no-op; every other error restarts with backoff.
          .then((keepRunning) => {
            if (keepRunning) restartAfter(err);
          });
      },
    };
  }

  async function ensureWatcher(
    account: SyncableAccount,
    plugin: InboundMailProviderPlugin,
  ): Promise<void> {
    // skip: provider without live push; the reconciliation poll covers the account.
    if (!plugin.watch) return;
    const stale = watchers.get(account.id);
    if (stale?.stop && stale.trustedAuthservId !== (account.trustedAuthservId ?? null)) {
      await stopWatcher(account.id);
    }
    const existing = watchers.get(account.id);
    // skip: the watcher is already running, starting, or scheduled for restart.
    if (existing?.stop || existing?.restartTimer || existing?.starting) return;

    const state = existing ?? newWatcherState();
    watchers.set(account.id, state);
    state.starting = true;

    const leaseResult = await watchLease.acquire(account, state);
    if (leaseResult !== "acquired") {
      if (leaseResult === "no-token" && !existing) watchers.delete(account.id);
      state.starting = false;
      // skip: no-token means the poll still covers the account and the next tick retries; stale means stopWatcher retired this state.
      return;
    }

    const generation = state.generation;

    const scheduleRestart = (err: unknown) => {
      // skip: stopped or superseded generation; a restart would create a zombie watcher.
      if (!isRunning() || state.generation !== generation) return;
      state.stop = null;
      const delay = state.backoffMs;
      state.backoffMs = Math.min(state.backoffMs * 2, backoffMaxMs);
      log(
        `inbound-mail: watch for account ${account.id} died (${describeError(err)}) — restart in ${delay}ms`,
      );
      void markAccount(account, { watchState: `backoff:${delay}ms` }, "watch_supervisor").catch(
        (markErr) =>
          log(
            `inbound-mail: markAccount(backoff) for account ${account.id} failed: ${describeError(markErr)}`,
          ),
      );
      state.restartTimer = setTimeout(() => {
        state.restartTimer = null;
        void ensureWatcher(account, plugin).catch((restartErr) =>
          log(
            `inbound-mail: watch restart for account ${account.id} failed: ${describeError(restartErr)}`,
          ),
        );
      }, delay);
    };

    state.trustedAuthservId = account.trustedAuthservId ?? null;
    try {
      const accessToken = await args.resolveAccessToken(account, plugin);
      const stop = await plugin.watch(
        providerCtx,
        account,
        watchHandlers(account, scheduleRestart),
        accessToken !== undefined ? { accessToken } : undefined,
      );
      if (state.generation !== generation || !isRunning()) {
        await stop();
        // skip: stop() ran while connecting; the watcher was torn down right away.
        return;
      }
      state.stop = stop;
      state.backoffMs = backoffInitialMs;
      // Await — fire-and-forget raced with a later auth_error mark under
      // try-first waitFor (isWatching true before projection settled). Caught
      // here: a projection-write hiccup is not a sync failure — the watch itself
      // is healthy, so it must not trigger handleSyncError's
      // backoff/restart/auth_error handling below.
      await markAccount(account, { watchState: "watching" }, "watch_supervisor").catch((err) =>
        log(
          `inbound-mail: markAccount(watching) for account ${account.id} failed: ${describeError(err)}`,
        ),
      );
      args.scheduleCatchUp(account, plugin);
    } catch (err) {
      const keepRunning = await args.handleSyncError(account, err);
      if (keepRunning) scheduleRestart(err);
    } finally {
      state.starting = false;
    }
  }

  async function stopWatcher(accountId: string): Promise<void> {
    const state = watchers.get(accountId);
    // skip: no watcher state for this account; it is already torn down.
    if (!state) return;
    state.generation += 1;
    if (state.restartTimer) clearTimeout(state.restartTimer);
    if (state.renewTimer) clearTimeout(state.renewTimer);
    state.restartTimer = null;
    state.renewTimer = null;
    const stop = state.stop;
    state.stop = null;
    // Read the token before clearing it: only OUR claim gets released — a
    // caller that already cleared lockToken (lease-lost path in
    // scheduleRenew) means someone else may own it by now.
    const lockToken = state.lockToken;
    state.lockToken = null;
    watchers.delete(accountId);
    if (stop) {
      try {
        await stop();
      } catch (err) {
        log(`inbound-mail: stop watcher ${accountId} failed: ${describeError(err)}`);
      }
    }
    if (lockToken) {
      try {
        await supervisorDeps.lock.release(accountId, lockToken);
      } catch (err) {
        log(
          `inbound-mail: watch lease release for account ${accountId} failed: ${describeError(err)}`,
        );
      }
    }
  }

  return { ensureWatcher, stopWatcher, watchedAccountIds: () => watchers.keys() };
}
