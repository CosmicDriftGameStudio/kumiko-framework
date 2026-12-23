// createInboundMailSupervisor — the long-lived Foundation sync process:
// starts `plugin.watch()` (IMAP IDLE, seconds-level push) for each active
// account with reconnect backoff, and also runs the periodic reconciliation
// poll (default: 5 min) through `plugin.fetch()`.
// Deduplication in the ingest handler makes watch/poll overlap idempotent:
// the poll is the correctness anchor, while watch only reduces latency.
//
// The poll stays in the supervisor and is no `r.job` cron, because storeBody, the provider secrets
// and dispatchWrite are wired by the app inside the process and the watchers run per process anyway
// (decisions.md 2026-11-17). The app owner wires the supervisor in bin/server.ts:
//
//   const supervisor = createInboundMailSupervisor({
//     providerCtx: { registry: deps.registry, secrets, metricsFor: deps.metricsFor },
//     db,
//     dispatchWrite: ({ handlerQn, payload, tenantId }) =>
//       deps.dispatchSystemWrite({ handlerQn, payload, tenantId: tenantId as TenantId }),
//     // One DistributedLock (same Redis, same key prefix) shared across
//     // every worker process, so only one of them holds the IMAP IDLE
//     // connection per account.
//     lock: createDistributedLock(redis, `${RedisKeys.lock}inbound-mail:watch:`),
//   });
//   await supervisor.start();
//   // shutdown-hook: await supervisor.stop();
//
// **IDLE operational risk:** long-lived sockets run in-process.
// Backoff restart on onError, clean shutdown of every watcher, and the poll
// covering every gap mitigate this risk.
//
// **Multi-worker coordination:** every scheduled tick claims the poll lease
// `<accountId>:poll` per mailbox for one interval. A worker without the lease
// skips the fetch but still checks its watcher. A lock outage polls anyway.
// pollOnce(), wake and syncAccountNow take no lease. The watcher lease is
// described in watcher-lifecycle.ts.

import { SYSTEM_USER_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  systemScopedRunner,
  tenantScopedSecrets,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import { createAccountHealth } from "./account-health.ts";
import { createAccountPoller } from "./account-poll.ts";
import { pollScheduleOf, withPollDeadline } from "./account-poll-schedule.ts";
import { registerMailAccountWakeListener } from "./account-wake.ts";
import { InboundMailAccountStatuses, InboundMailFoundationHandlers } from "./constants.ts";
import { describeError } from "./describe-error.ts";
import { currentCountBucket } from "./ingest-failures.ts";
import { createOAuthAccessTokenManager, usesFoundationManagedOAuth } from "./oauth-access-token.ts";
import { createPollLease } from "./poll-lease.ts";
import {
  isInboundAuthError,
  isInboundCursorInvalidError,
  isInboundRateLimitError,
} from "./provider-errors.ts";
import { resolveInboundProviderForAccount } from "./provider-factory.ts";
import { createMessageIngester } from "./supervisor-ingest.ts";
import {
  createSyncAccountNow,
  type InFlightSyncs,
  runExclusivePerAccount,
} from "./sync-account-now.ts";
import { createSyncCursorStore } from "./sync-cursor-store.ts";
import { listSyncableAccounts, type SyncableAccount } from "./syncable-accounts.ts";
import type { InboundMailContext, InboundMailProviderPlugin, MailAccountRecord } from "./types.ts";
import { createWatchCatchUp } from "./watch-catch-up.ts";
import type { InboundMailSupervisor, InboundMailSupervisorDeps } from "./watch-supervisor-types.ts";
import { createWatcherLifecycle } from "./watcher-lifecycle.ts";

const DEFAULT_POLL_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_BACKFILL_WINDOW_DAYS = 30;
const DEFAULT_MAX_MESSAGES_PER_POLL = 200;

export function createInboundMailSupervisor(
  deps: InboundMailSupervisorDeps,
): InboundMailSupervisor {
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const backfillWindowDays = deps.backfillWindowDays ?? DEFAULT_BACKFILL_WINDOW_DAYS;
  const maxMessagesPerPoll = deps.maxMessagesPerPoll ?? DEFAULT_MAX_MESSAGES_PER_POLL;
  const { pollConcurrency, accountPollDeadlineMs } = pollScheduleOf(deps);
  const log = deps.log ?? (() => {});
  // The supervisor runs outside any request: secret reads need an audit
  // identity, and under enforced row-level security they need the account's
  // tenant scope, or the credential row is invisible and reads as missing.
  const providerCtx: InboundMailContext = {
    ...deps.providerCtx,
    auditUserId: deps.providerCtx.auditUserId ?? SYSTEM_USER_ID,
    ...(deps.providerCtx.secrets && { secrets: tenantScopedSecrets(deps.providerCtx.secrets) }),
  };
  const systemDb = systemScopedRunner(
    deps.db,
    "mail sync supervisor polls accounts and cursors of all tenants outside a request",
  );
  const oauthTokens =
    deps.oauthTokens ??
    (providerCtx.secrets
      ? createOAuthAccessTokenManager({
          db: systemDb,
          secrets: providerCtx.secrets,
          providerCtx,
        })
      : undefined);

  // Undefined for non-OAuth accounts. A refresh failure propagates into the
  // caller's handleSyncError: InboundAuthError → auth_error, anything else
  // → transient retry.
  async function resolveAccessToken(
    account: MailAccountRecord,
    plugin: InboundMailProviderPlugin,
  ): Promise<string | undefined> {
    if (!usesFoundationManagedOAuth(account, plugin)) return undefined;
    if (!oauthTokens) {
      throw new Error("oauth account needs a secrets context for token refresh");
    }
    return oauthTokens.getAccessToken(account, plugin);
  }

  let running = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let pollInFlight: Promise<void> | null = null;
  let unregisterWake: (() => void) | null = null;

  const cursors = createSyncCursorStore(systemDb);

  const ingester = createMessageIngester({
    db: systemDb,
    dispatchWrite: deps.dispatchWrite,
    log,
    ...(deps.storeBody && { storeBody: deps.storeBody }),
  });
  const health = createAccountHealth({ db: systemDb, dispatchWrite: deps.dispatchWrite, log });

  async function markAccount(
    account: MailAccountRecord,
    fields: { status?: string; watchState?: string },
    reason: string,
  ): Promise<void> {
    await deps.dispatchWrite({
      handlerQn: InboundMailFoundationHandlers.updateAccount,
      tenantId: account.tenantId,
      payload: { accountId: account.id, ...fields, reason },
    });
  }

  // ---------------------------------------------------------------
  // Error semantics, shared by poll and watch. Returns true when the
  // account may keep running.
  // ---------------------------------------------------------------
  async function handleSyncError(account: MailAccountRecord, err: unknown): Promise<boolean> {
    if (isInboundAuthError(err)) {
      log(`inbound-mail: account ${account.id} auth error — needs re-connect`);
      await stopWatcher(account.id);
      await markAccount(
        account,
        { status: InboundMailAccountStatuses.authError, watchState: "idle" },
        "watch_supervisor",
      );
      return false;
    }
    if (isInboundRateLimitError(err)) {
      log(`inbound-mail: account ${account.id} rate-limited (retryAfter ${err.retryAfterMs}ms)`);
      return true; // The next tick retries it
    }
    if (isInboundCursorInvalidError(err)) {
      log(`inbound-mail: account ${account.id} cursor invalid — full resync in backfill window`);
      await cursors.reset(account.id);
      return true;
    }
    // Transient or unknown error: log it and retry on the next tick.
    log(`inbound-mail: account ${account.id} sync error: ${describeError(err)}`);
    return true;
  }

  const { pollAccount } = createAccountPoller({
    systemDb,
    cursors,
    ingester,
    health,
    providerCtx,
    dispatchWrite: deps.dispatchWrite,
    backfillWindowDays,
    maxMessagesPerPoll,
    resolveAccessToken,
    handleSyncError,
    log,
  });

  function resolvePluginOrLog(account: SyncableAccount): InboundMailProviderPlugin | undefined {
    try {
      return resolveInboundProviderForAccount(providerCtx, account);
    } catch (err) {
      log(`inbound-mail: ${describeError(err)}`);
      return undefined;
    }
  }

  const inFlightSyncs: InFlightSyncs = new Map();
  const pollLease = createPollLease({ lock: deps.lock, pollIntervalMs, log });

  const pollAccountWithDeadline = withPollDeadline(pollAccount, {
    ms: accountPollDeadlineMs,
    onDeadline: async (account) => {
      log(
        `inbound-mail: account ${account.id} sync passed its ${accountPollDeadlineMs}ms deadline`,
      );
      await health.onPollFailure(account, "transient");
    },
  });

  async function pollAccountOfTick(
    account: SyncableAccount,
    plugin: InboundMailProviderPlugin,
    claimPollLease: boolean,
  ): Promise<void> {
    // Joining would hang this tick on the same stuck sync; wake and syncAccountNow still join.
    if (inFlightSyncs.has(account.id)) {
      log(`inbound-mail: account ${account.id} is still syncing, skipped this tick`);
    } else if (claimPollLease && !(await pollLease.claim(account.id))) {
      // skip: a peer worker holds this mailbox's poll lease for the current interval.
    } else {
      await runExclusivePerAccount(inFlightSyncs, account.id, async () => {
        await pollAccountWithDeadline(account, plugin, {
          countBucket: currentCountBucket(deps.now, pollIntervalMs),
        });
      });
    }
    if (running) await ensureWatcher(account, plugin);
  }

  async function pollTick(claimPollLease: boolean): Promise<void> {
    const accounts = await listSyncableAccounts(systemDb, log, { health });
    // One account failing must not abort the others, and mapWithConcurrency would reject on the first error.
    await mapWithConcurrency(accounts, Math.max(1, pollConcurrency), async (account) => {
      try {
        const plugin = resolvePluginOrLog(account);
        if (plugin) await pollAccountOfTick(account, plugin, claimPollLease);
      } catch (err) {
        log(`inbound-mail: account ${account.id} tick failed: ${describeError(err)}`);
      }
    });
    // Remove watchers for accounts that are no longer syncable.
    const syncableIds = new Set(accounts.map((a) => a.id));
    for (const accountId of watchedAccountIds()) {
      if (!syncableIds.has(accountId)) await stopWatcher(accountId);
    }
  }

  const watchCatchUp = createWatchCatchUp({
    inFlight: inFlightSyncs,
    pollAccount: pollAccountWithDeadline,
    isRunning: () => running,
    log,
  });

  const { ensureWatcher, stopWatcher, watchedAccountIds } = createWatcherLifecycle({
    supervisorDeps: deps,
    providerCtx,
    ingester,
    resolveAccessToken,
    handleSyncError,
    markAccount,
    scheduleCatchUp: watchCatchUp.schedule,
    isRunning: () => running,
    log,
  });

  const syncAccountNow = createSyncAccountNow({
    inFlight: inFlightSyncs,
    loadAccount: async (onlyAccountId) =>
      (await listSyncableAccounts(systemDb, log, { onlyAccountId }))[0],
    resolvePlugin: resolvePluginOrLog,
    pollAccount: pollAccountWithDeadline,
    ensureWatcher,
    isRunning: () => running,
  });

  // ---------------------------------------------------------------
  // Lifecycle.
  // ---------------------------------------------------------------
  function scheduleNextPoll(): void {
    // skip: the supervisor is stopped; do not schedule another poll tick.
    if (!running) return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      pollInFlight = pollTick(true)
        .catch((err) => log(`inbound-mail: poll tick failed: ${describeError(err)}`))
        .finally(() => {
          pollInFlight = null;
          scheduleNextPoll();
        });
    }, pollIntervalMs);
  }

  return {
    async start() {
      // skip: already started; start() is idempotent.
      if (running) return;
      running = true;
      unregisterWake = registerMailAccountWakeListener((_tenantId, accountId) => {
        syncAccountNow(accountId).catch((err) =>
          log(`inbound-mail: wake sync for account ${accountId} failed: ${describeError(err)}`),
        );
      });
      await pollTick(true);
      scheduleNextPoll();
    },
    pollOnce: () => pollTick(false),
    syncAccountNow,
    async stop() {
      running = false;
      unregisterWake?.();
      unregisterWake = null;
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (pollInFlight !== null) await pollInFlight;
      await Promise.allSettled([...inFlightSyncs.values(), watchCatchUp.settled()]);
      for (const accountId of [...watchedAccountIds()]) {
        await stopWatcher(accountId);
      }
      await pollLease.releaseAll();
    },
  };
}
