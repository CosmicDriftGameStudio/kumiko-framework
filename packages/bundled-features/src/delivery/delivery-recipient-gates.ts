import { blockedAddressEntry, loadBlockedAddresses } from "./address-block.ts";
import { collectedMailHoursOf } from "./collected-mail-hours.ts";
import { COLLECTED_MAIL_NOTIFICATION } from "./constants.ts";
import type { AddressOptOutKey } from "./db/queries/address-opt-outs.ts";
import type { NotificationPolicyRow } from "./db/queries/policies.ts";
import { appHasInbox } from "./delivery-channels.ts";
import { type ChannelGate, uncatalogedPreferenceVerdict } from "./delivery-gates.ts";
import { type Attempt, entryFor, logDelivery, logSkip, type NotifyRun } from "./delivery-run.ts";
import { killSwitchVerdictOf } from "./kill-switch.ts";
import { catalogPreferenceVerdict, isChannelAllowedByCatalog } from "./notification-catalog.ts";
import type { PreferencesByUser } from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import { isAddressSuppressed, loadSuppressedAddresses } from "./suppressed-addresses.ts";

export const suppressedAmong = (run: NotifyRun, addresses: Iterable<string>) =>
  loadSuppressedAddresses(
    run.service.registry,
    run.db,
    run.tenantId,
    run.notificationType,
    run.priority,
    addresses,
  );

export type AddressLists = {
  readonly suppressed: ReadonlySet<AddressOptOutKey>;
  readonly blocked: ReadonlySet<string>;
};

// True when the address opted out or is blocked; the skip is logged then. Without `known`, the
// lists are loaded for this one address.
export async function skippedForAddress(
  run: NotifyRun,
  { channel, address, recipientId }: Attempt,
  known: AddressLists | undefined,
): Promise<boolean> {
  const suppressed = known?.suppressed ?? (await suppressedAmong(run, [address]));
  // Same override rule as user preferences. No address is recorded: the recipient withdrew.
  if (!run.isSecurity && isAddressSuppressed(suppressed, address, channel.name)) {
    await logSkip(run, channel.name, recipientId, "unsubscribed");
    return true;
  }
  const blocked = known?.blocked ?? (await loadBlockedAddresses(run.db, run.tenantId, [address]));
  const blockedEntry = await blockedAddressEntry(run.db, run.service.registry, blocked, {
    ...entryFor(run, channel.name, recipientId),
    address,
  });
  if (blockedEntry === undefined) return false;
  await logDelivery(run, blockedEntry);
  return true;
}

export const requiresOptIn = (run: NotifyRun) =>
  run.service.registry.getAllNotifications().get(run.notificationType)?.requiresOptIn === true;

// Catalog channel list, kill switch, then the preference — the order skips are reported in.
export async function evaluateChannelGate(
  run: NotifyRun,
  channelName: string,
  preferenceVerdict: () => ChannelGate,
): Promise<ChannelGate> {
  const { catalogEntry, killSwitchVerdicts, tenantId } = run;
  if (catalogEntry !== undefined && !isChannelAllowedByCatalog(catalogEntry, channelName)) {
    return "channel_not_allowed";
  }
  const { isChannelKilled } = run.service;
  if (await killSwitchVerdictOf(isChannelKilled, killSwitchVerdicts, tenantId, channelName)) {
    return "channel_disabled";
  }
  return preferenceVerdict();
}

export type Preferences = {
  readonly preferences: PreferencesByUser;
  readonly policies: ReadonlyMap<string, readonly NotificationPolicyRow[]>;
};

export function userGate(
  run: NotifyRun,
  { preferences, policies }: Preferences,
  userId: string,
  channelName: string,
): Promise<ChannelGate> {
  return evaluateChannelGate(run, channelName, () => {
    const { registry } = run.service;
    const { catalogEntry, notificationType, priority } = run;
    const rows = preferences.get(userId) ?? [];
    if (catalogEntry !== undefined) {
      return catalogPreferenceVerdict({
        entry: catalogEntry,
        rows,
        policies: policies.get(userId) ?? [],
        names: notificationTypeNames(registry, notificationType),
        channelName,
        collectedHours: collectedMailHoursOf(registry),
        hasInbox: appHasInbox(registry),
      });
    }
    // The collected mail's items were each judged against the person's own choices already; an
    // old blanket opt-out must not drop what the finer "collected" choice asked for.
    if (notificationType === COLLECTED_MAIL_NOTIFICATION) return "open";
    return uncatalogedPreferenceVerdict(registry, rows, notificationType, channelName, priority);
  });
}

// Without explicit channels a channel outside the catalog entry is no target at all and writes no
// attempt; one the caller named goes on to evaluateChannelGate and is logged as channel_not_allowed.
export function isChannelSelected(run: NotifyRun, channelName: string): boolean {
  if (run.channelNames !== undefined) return run.channelNames.has(channelName);
  return (
    run.catalogEntry === undefined || isChannelAllowedByCatalog(run.catalogEntry, channelName)
  );
}
