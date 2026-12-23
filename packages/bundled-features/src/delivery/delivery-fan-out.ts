import { type NotifyOptions, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { errorKindOf } from "../shared/index.ts";
import {
  resolveSubstituteCopies,
  type SubstituteCopy,
  tenantToday,
} from "./absence-substitutes.ts";
import { loadBlockedAddresses } from "./address-block.ts";
import { buildChannelContext, withSystemDbFor } from "./channel-context.ts";
import { type NotificationPolicyRow, selectPoliciesForMembers } from "./db/queries/policies.ts";
import { sendUnlessSkipped } from "./delivery-attempt.ts";
import type { ChannelGate } from "./delivery-gates.ts";
import {
  type AddressLists,
  evaluateChannelGate,
  isChannelSelected,
  type Preferences,
  requiresOptIn,
  skippedForAddress,
  suppressedAmong,
  userGate,
} from "./delivery-recipient-gates.ts";
import { entryFor, logFailure, logSkip, type NotifyRun } from "./delivery-run.ts";
import { preferenceTypeNamesFor } from "./notification-catalog.ts";
import { loadPreferencesByUser } from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import { resolveUserIdsForTenant } from "./tenant-recipients.ts";
import type { ChannelContext, DeliveryChannel } from "./types.ts";

function tenantChannelContext(run: NotifyRun): ChannelContext {
  const { registry, sseBroker, secrets, tenantConfigFor, logError } = run.service;
  return buildChannelContext(
    run.db,
    registry,
    sseBroker,
    run.tenantId,
    secrets,
    tenantConfigFor?.(run.tenantId),
    {
      filesForTenant: run.filesForTenant,
      idempotencyKey: run.idempotencyKey,
      log: logError,
      notifyCallId: run.callId,
      subjectKey: run.subjectKey,
      notifiedAtEpochMs: run.notifiedAtEpochMs,
      platformConfig: tenantConfigFor?.(SYSTEM_TENANT_ID),
    },
  );
}

type PrefetchedRecipients = Preferences & {
  readonly addresses: ReadonlyMap<string, string | null>;
  readonly gates: ReadonlyMap<string, ChannelGate>;
};

const recipientChannelKey = (userId: string, channelName: string) => `${userId}|${channelName}`;

// Resolves every user's channel addresses up front so the opt-out lookup can
// cover them all at once. A resolve that throws stays out of the address map:
// the delivery loop resolves it again and reports channel_error as before.
// Channels that are gated (kill switch, preferences) are never resolved
// here: resolve may have side effects and deliverToUser skips those channels. The
// gate verdict is kept so deliverToUser does not query it a second time.
async function prefetchRecipients(
  run: NotifyRun,
  userIds: readonly string[],
): Promise<PrefetchedRecipients> {
  const { registry, channels, logError } = run.service;
  const addresses = new Map<string, string | null>();
  const gates = new Map<string, ChannelGate>();
  const preferences = await loadPreferencesByUser(
    run.db,
    run.tenantId,
    userIds,
    preferenceTypeNamesFor(notificationTypeNames(registry, run.notificationType), run.catalogEntry),
  );
  const policies =
    run.catalogEntry === undefined
      ? new Map<string, readonly NotificationPolicyRow[]>()
      : await selectPoliciesForMembers(run.db, run.tenantId, userIds);
  const tenantCtx = tenantChannelContext(run);
  for (const userId of userIds) {
    for (const channel of channels) {
      if (!channel.resolve || !isChannelSelected(run, channel.name)) continue;
      const key = recipientChannelKey(userId, channel.name);
      try {
        const gate = await userGate(run, { preferences, policies }, userId, channel.name);
        gates.set(key, gate);
        if (gate !== "open") continue;
        addresses.set(
          key,
          await channel.resolve(userId, withSystemDbFor(tenantCtx, run.db, channel.name)),
        );
      } catch (err) {
        // The per-recipient delivery path resolves again and decides the outcome; this only surfaces the early failure.
        logError.warn("channel pre-resolve failed", {
          channel: channel.name,
          notificationType: run.notificationType,
          error: errorKindOf(err),
        });
      }
    }
  }
  return { addresses, gates, preferences, policies };
}

type Lookups = PrefetchedRecipients & AddressLists;

async function deliverToUserOnChannel(
  run: NotifyRun,
  lookups: Lookups,
  userId: string,
  channel: DeliveryChannel,
  channelCtx: ChannelContext,
): Promise<void> {
  const key = recipientChannelKey(userId, channel.name);
  const gate = lookups.gates.get(key) ?? (await userGate(run, lookups, userId, channel.name));
  if (gate !== "open") {
    await logSkip(run, channel.name, userId, gate);
    return;
  }

  const wasPrefetched = lookups.addresses.has(key);
  const address = wasPrefetched
    ? lookups.addresses.get(key)
    : await channel.resolve?.(userId, channelCtx);
  if (!address) {
    await logSkip(run, channel.name, userId, "no_address");
    return;
  }

  const recipient = { kind: "user", userId } as const;
  const attempt = { channel, channelCtx, address, recipientId: userId, recipient };
  // A fallback resolve yields an address the batched lookups never covered.
  if (await skippedForAddress(run, attempt, wasPrefetched ? lookups : undefined)) return;
  await sendUnlessSkipped(run, attempt);
}

async function deliverToUser(run: NotifyRun, lookups: Lookups, userId: string): Promise<void> {
  const tenantCtx = tenantChannelContext(run);
  for (const channel of run.service.channels) {
    // Route-only channel (no per-user address): not a user-notification target.
    if (!channel.resolve || !isChannelSelected(run, channel.name)) continue;
    const channelCtx = withSystemDbFor(tenantCtx, run.db, channel.name);
    try {
      await deliverToUserOnChannel(run, lookups, userId, channel, channelCtx);
    } catch (err) {
      const failed = { ...entryFor(run, channel.name, userId), recipientAddress: null };
      await logFailure(run, failed, "channel_error", err);
    }
  }
}

export async function deliverDirect(
  run: NotifyRun,
  route: Readonly<Record<string, string>>,
  recipientId: string | null,
): Promise<void> {
  const tenantCtx = tenantChannelContext(run);
  const lists: AddressLists = {
    suppressed: await suppressedAmong(run, Object.values(route)),
    blocked: await loadBlockedAddresses(run.db, run.tenantId, Object.values(route)),
  };

  // Direct routing skips preferences (no user account) but NOT rate limit
  // — direct sends can still be abused (webhook replays, test harnesses).
  for (const channel of run.service.channels) {
    const address = route[channel.name];
    if (!address) continue;
    const channelCtx = withSystemDbFor(tenantCtx, run.db, channel.name);
    // An address without an account can never have given the explicit consent.
    const gate = await evaluateChannelGate(run, channel.name, () =>
      requiresOptIn(run) ? "preference_disabled" : "open",
    );
    if (gate !== "open") {
      await logSkip(run, channel.name, recipientId, gate);
      continue;
    }
    const recipient = { kind: "address", address } as const;
    const attempt = { channel, channelCtx, address, recipientId, recipient };
    if (await skippedForAddress(run, attempt, lists)) continue;
    try {
      await sendUnlessSkipped(run, attempt);
    } catch (err) {
      const failed = { ...entryFor(run, channel.name, recipientId), recipientAddress: address };
      await logFailure(run, failed, "channel_error", err);
    }
  }
}

async function recipientIdsOf(
  run: NotifyRun,
  to: NonNullable<NotifyOptions["to"]>,
): Promise<readonly string[]> {
  if (typeof to === "string") return [to];
  if ("tenant" in to) {
    const { registry, tenantUserIdsQuery, escapeHatchAuditSink, logError: log } = run.service;
    const deps = { registry, tenantUserIdsQuery, escapeHatchAuditSink, log };
    return resolveUserIdsForTenant(deps, run.db, to.tenant, to.roles);
  }
  return to;
}

// Never throws: a failing absence lookup must not stop the normal delivery.
async function substituteCopiesFor(
  run: NotifyRun,
  userIds: readonly string[],
): Promise<readonly SubstituteCopy[]> {
  const entry = run.catalogEntry;
  if (entry?.substitute !== true || run.isSecurity) return [];
  try {
    return await resolveSubstituteCopies({
      db: run.db,
      tenantId: run.tenantId,
      recipientIds: userIds,
      today: await tenantToday(run.service.tenantConfigFor?.(run.tenantId)),
      entry,
    });
  } catch (err) {
    run.service.logError.warn("substitute lookup failed, the normal delivery goes on", {
      notificationType: run.notificationType,
      error: errorKindOf(err),
    });
    return [];
  }
}

export async function deliverToRecipients(
  run: NotifyRun,
  to: NonNullable<NotifyOptions["to"]>,
): Promise<void> {
  const userIds = await recipientIdsOf(run, to);
  const copies = await substituteCopiesFor(run, userIds);
  const everyone = [...userIds, ...copies.map((copy) => copy.substituteUserId)];
  // Nothing to load when no stored preference can change the outcome.
  const skipsPreferences =
    run.isSecurity && (run.catalogEntry !== undefined || !requiresOptIn(run));
  const prefetched: PrefetchedRecipients = skipsPreferences
    ? { addresses: new Map(), gates: new Map(), preferences: new Map(), policies: new Map() }
    : await prefetchRecipients(run, everyone);
  const known = [...prefetched.addresses.values()].filter(
    (address): address is string => !!address,
  );
  const lookups: Lookups = {
    ...prefetched,
    suppressed: await suppressedAmong(run, known),
    blocked: await loadBlockedAddresses(run.db, run.tenantId, known),
  };

  for (const userId of userIds) {
    await deliverToUser(run, lookups, userId);
  }

  // The caller's unsubscribe link belongs to the absent person; a substitute copy carries none.
  const { unsubscribeUrl: _absentPersonsLink, ...copyData } = run.data ?? {};
  for (const copy of copies) {
    const copyRun = { ...run, onBehalf: copy, data: copyData };
    await deliverToUser(copyRun, lookups, copy.substituteUserId);
  }
}
