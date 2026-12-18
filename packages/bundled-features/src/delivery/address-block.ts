import {
  createEventStoreExecutor,
  type DbRunner,
  fetchOne,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type NotifyPriority,
  type Registry,
  type TenantId,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import { generateDeterministicId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { hashUnsubscribeAddress } from "./address-opt-out.ts";
import { EMAIL_CHANNEL_NAME } from "./constants.ts";
import { catalogEntryOf, overridesOptOut } from "./notification-catalog.ts";
import {
  deliveryAttemptsTable,
  notificationAddressBlockEntity,
  notificationAddressBlocksTable,
} from "./tables.ts";
import type { DeliveryLogEntry } from "./types.ts";

const executor = createEventStoreExecutor(
  notificationAddressBlocksTable,
  notificationAddressBlockEntity,
  { entityName: "notification-address-block" },
);

// A blocked address still gets this many security mails per day: a login code must arrive
// even when the address bounced once, but a bouncing address must not be hammered.
const BLOCKED_ADDRESS_SECURITY_MAILS_PER_DAY = 3;

// With a catalog entry only kind "security" counts; without one the caller's critical priority does.
export function isSecurityMail(
  registry: Registry,
  notificationType: string,
  priority: NotifyPriority,
): boolean {
  const entry = catalogEntryOf(registry, notificationType);
  return entry === undefined ? priority === "critical" : overridesOptOut(entry);
}

type BlockRow = { readonly id: string; readonly version: number; readonly active: boolean };

// One stream per (tenant, address) for good: a lifted block is switched off, never deleted.
function blockAggregateId(tenantId: TenantId, addressHash: string): string {
  return generateDeterministicId(
    "delivery:notification-address-block",
    `${tenantId}|${addressHash}`,
  );
}

function lookup(db: TenantDb, tenantId: TenantId, addressHash: string) {
  return fetchOne<BlockRow>(db, notificationAddressBlocksTable, { tenantId, addressHash });
}

// When an active block was last set; undefined without one. A lift comes from a mail sent after this.
export async function activeBlockSetAt(
  db: TenantDb,
  tenantId: TenantId,
  addressHash: string,
): Promise<Temporal.Instant | undefined> {
  const row = await fetchOne<{
    active: boolean;
    insertedAt: Temporal.Instant;
    modifiedAt: Temporal.Instant | null;
  }>(db, notificationAddressBlocksTable, { tenantId, addressHash });
  return row?.active ? (row.modifiedAt ?? row.insertedAt) : undefined;
}

export type SetAddressBlockInput = {
  readonly tenantId: TenantId;
  readonly addressHash: string;
  readonly active: boolean;
  // Who lifted it; null when the block is (re)set.
  readonly liftedBy: string | null;
};

async function applyToExisting(
  db: TenantDb,
  existing: BlockRow,
  input: SetAddressBlockInput,
): Promise<WriteResult<SetAddressBlockInput>> {
  // skip: a lift of an already lifted block changes nothing
  if (!input.active && !existing.active) return { isSuccess: true, data: input };
  // A repeated bounce of a live block is written again: it moves the time a later "delivered" is compared against.
  const updated = await executor.update(
    {
      id: existing.id,
      version: existing.version,
      changes: { active: input.active, liftedBy: input.liftedBy },
    },
    createSystemUser(input.tenantId),
    db,
  );
  return updated.isSuccess ? { isSuccess: true, data: input } : updated;
}

// Create-or-toggle on the deterministic id; the loser of a concurrent first write re-reads and updates.
export async function setAddressBlock(
  db: TenantDb,
  input: SetAddressBlockInput,
): Promise<WriteResult<SetAddressBlockInput>> {
  const existing = await lookup(db, input.tenantId, input.addressHash);
  if (existing) return applyToExisting(db, existing, input);
  // skip: lifting a block that never existed is already the wanted end state
  if (!input.active) return { isSuccess: true, data: input };

  const created = await executor.create(
    {
      id: blockAggregateId(input.tenantId, input.addressHash),
      addressHash: input.addressHash,
      reason: "undeliverable",
      active: true,
    },
    createSystemUser(input.tenantId),
    db,
  );
  if (created.isSuccess) return { isSuccess: true, data: input };
  if (created.error.code !== VERSION_CONFLICT_CODE) return created;
  const afterRace = await lookup(db, input.tenantId, input.addressHash);
  return afterRace ? applyToExisting(db, afterRace, input) : created;
}

export async function selectBlockedAddressHashes(
  db: DbRunner,
  tenantId: TenantId,
  addressHashes: readonly string[],
): Promise<ReadonlySet<string>> {
  if (addressHashes.length === 0) return new Set();
  const rows = await selectMany<{ addressHash: string }>(db, notificationAddressBlocksTable, {
    tenantId,
    active: true,
    addressHash: { in: addressHashes },
  });
  return new Set(rows.map((row) => row.addressHash));
}

// Counts the security mails that were queued, sent or failed. Ordinary mails before the block and
// skipped ones do not use up the allowance of a login code.
async function countRecentSecurityMails(
  db: DbRunner,
  registry: Registry,
  tenantId: TenantId,
  addressHash: string,
  now: Temporal.Instant,
): Promise<number> {
  const rows = await selectMany<{ notificationType: string; priority: NotifyPriority }>(
    db,
    deliveryAttemptsTable,
    {
      tenantId,
      addressHash,
      channel: EMAIL_CHANNEL_NAME,
      status: { in: ["queued", "sent", "failed"] },
      createdAt: { gte: now.subtract({ hours: 24 }) },
    },
    { fields: ["notificationType", "priority"] },
  );
  return rows.filter((row) => isSecurityMail(registry, row.notificationType, row.priority)).length;
}

// Bounces come from mail, so only mail addresses carry a hash for the block and the address search.
export function mailAddressHash(channelName: string, address: string): string | undefined {
  return channelName === EMAIL_CHANNEL_NAME ? hashUnsubscribeAddress(address) : undefined;
}

// One query per notify() call, like the opt-outs; no hash key means nothing to look up.
export function loadBlockedAddresses(
  db: DbRunner,
  tenantId: TenantId,
  addresses: Iterable<string>,
): Promise<ReadonlySet<string>> {
  const addressHashes = new Set<string>();
  for (const address of addresses) {
    const addressHash = mailAddressHash(EMAIL_CHANNEL_NAME, address);
    if (addressHash !== undefined) addressHashes.add(addressHash);
  }
  return selectBlockedAddressHashes(db, tenantId, [...addressHashes]);
}

type AddressedMessage = Pick<
  DeliveryLogEntry,
  "tenantId" | "notificationType" | "channel" | "recipientId" | "priority"
> & { readonly address: string };

// The skip entry for a blocked address, undefined when the message may go out: security mails
// pass (a login code must arrive) up to a daily cap, so a bouncing address is not hammered.
export async function blockedAddressEntry(
  db: DbRunner,
  registry: Registry,
  blocked: ReadonlySet<string>,
  { address, ...message }: AddressedMessage,
): Promise<DeliveryLogEntry | undefined> {
  const addressHash = mailAddressHash(message.channel, address);
  if (addressHash === undefined || !blocked.has(addressHash)) return undefined;
  const skipped = { ...message, recipientAddress: null, status: "skipped", addressHash } as const;
  if (!isSecurityMail(registry, message.notificationType, message.priority)) {
    return { ...skipped, error: "address_blocked" };
  }
  const recent = await countRecentSecurityMails(
    db,
    registry,
    message.tenantId,
    addressHash,
    Temporal.Now.instant(),
  );
  return recent >= BLOCKED_ADDRESS_SECURITY_MAILS_PER_DAY
    ? { ...skipped, error: "blocked_address_daily_limit" }
    : undefined;
}
