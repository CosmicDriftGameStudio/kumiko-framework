import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import type { NotifyPriority, Registry, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { isSecurityMail } from "./address-block.ts";
import { hashUnsubscribeAddress } from "./address-opt-out.ts";
import {
  type AddressOptOutKey,
  addressOptOutKey,
  selectOptedOutAddresses,
} from "./db/queries/address-opt-outs.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";

// Shared by deliverToUser (resolved account address) and deliverDirect (a
// route address with no user account) — same suppression rule either way:
// no blind-index key configured means no hash, so nothing to look up. One
// query per notify() call, not per recipient and channel.
export async function loadSuppressedAddresses(
  registry: Registry,
  db: DbConnection,
  tenantId: TenantId,
  notificationType: string,
  priority: NotifyPriority,
  addresses: Iterable<string>,
): Promise<ReadonlySet<AddressOptOutKey>> {
  if (isSecurityMail(registry, notificationType, priority)) return new Set();
  const addressHashes = new Set<string>();
  for (const address of addresses) {
    const addressHash = hashUnsubscribeAddress(address);
    if (addressHash !== undefined) addressHashes.add(addressHash);
  }
  return selectOptedOutAddresses(db, tenantId, notificationTypeNames(registry, notificationType), [
    ...addressHashes,
  ]);
}

export function isAddressSuppressed(
  suppressed: ReadonlySet<AddressOptOutKey>,
  address: string,
  channelName: string,
): boolean {
  const addressHash = hashUnsubscribeAddress(address);
  return addressHash !== undefined && suppressed.has(addressOptOutKey(addressHash, channelName));
}
