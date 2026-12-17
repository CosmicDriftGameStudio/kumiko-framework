// Shared delivery-attempt event writer. Used both synchronously by the
// delivery-service (inline channels, skips) and asynchronously by
// the delivery.send job handler — keeping the append +
// inline-projection logic in one place so both paths produce identical rows.

import type { DbConnection, DbRunner } from "@cosmicdrift/kumiko-framework/db";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { append, getStreamVersion } from "@cosmicdrift/kumiko-framework/event-store";
import { runProjectionsForEvent } from "@cosmicdrift/kumiko-framework/pipeline";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { hashUnsubscribeAddress } from "./address-opt-out.ts";
import {
  DELIVERY_ATTEMPT_AGGREGATE_TYPE,
  DELIVERY_ATTEMPT_EVENT,
  DELIVERY_CHANNEL_EXTENSION,
} from "./constants.ts";
import { deliveryAttemptSchema } from "./events.ts";
import { maskRecipientAddress, maskRecipientAddressOnce } from "./mask-recipient-address.ts";
import { type DeliveryLogEntry, isDeliveryChannelPlugin } from "./types.ts";

// Unknown channels count as personal: masking is the fail-closed default.
function addressIsConnectionName(registry: Registry, channelName: string): boolean {
  return registry
    .getExtensionUsages(DELIVERY_CHANNEL_EXTENSION)
    .some(
      (usage) =>
        usage.entityName === channelName &&
        isDeliveryChannelPlugin(usage.options) &&
        usage.options.addressKind === "connection-name",
    );
}

function loggedAddress(registry: Registry, entry: DeliveryLogEntry): string | null {
  return addressIsConnectionName(registry, entry.channel)
    ? entry.recipientAddress
    : maskRecipientAddress(entry.recipientAddress);
}

// Projection-side counterpart of loggedAddress: legacy events were appended with the full address.
export function rememberConnectionNameChannel(
  connectionNameChannels: Set<string>,
  channelName: string,
  channelOptions: unknown,
): void {
  if (isDeliveryChannelPlugin(channelOptions) && channelOptions.addressKind === "connection-name") {
    connectionNameChannels.add(channelName);
  }
}

export function projectedAttemptAddress(
  connectionNameChannels: ReadonlySet<string>,
  channel: string,
  recipientAddress: string | null,
): string | null {
  return connectionNameChannels.has(channel)
    ? recipientAddress
    : maskRecipientAddressOnce(recipientAddress);
}

// Kept apart from the masked address: the hash is what finds an attempt again by its address.
function addressHashOf(registry: Registry, entry: DeliveryLogEntry): string | undefined {
  if (entry.addressHash !== undefined) return entry.addressHash;
  if (entry.recipientAddress === null || addressIsConnectionName(registry, entry.channel)) {
    return undefined;
  }
  return hashUnsubscribeAddress(entry.recipientAddress);
}

// Shared append + inline-projection write (low-level append() does not
// auto-fire projections — only the dispatcher/executor paths do).
async function writeAttemptEvent(
  db: DbRunner,
  registry: Registry,
  attemptId: string,
  expectedVersion: number,
  entry: DeliveryLogEntry,
): Promise<void> {
  const { tenantId, addressHash: _handoff, ...rest } = entry;
  const addressHash = addressHashOf(registry, entry);
  // Masked here, the only place attempt events are written, so no event or projection row ever holds the full address.
  // Schema-parse to match ctx.events.append's guarantee: a payload drift between
  // service/job + feature-registration fails loudly here instead of landing on
  // the events-table and crashing a consumer later.
  const payload = deliveryAttemptSchema.parse({
    ...rest,
    recipientAddress: loggedAddress(registry, entry),
    ...(addressHash !== undefined && { addressHash }),
  });
  const stored = await append(db, {
    aggregateId: attemptId,
    aggregateType: DELIVERY_ATTEMPT_AGGREGATE_TYPE,
    tenantId,
    expectedVersion,
    type: DELIVERY_ATTEMPT_EVENT,
    payload,
    metadata: { userId: "system" },
  });
  await runProjectionsForEvent(stored, registry, db);
}

// Append one delivery-attempt event to `attemptId`'s stream — for the
// MULTI-EVENT path (queued → sent/failed follow-ups), where the stream may
// already carry the "queued" event and the real current version must be
// looked up.
export async function appendAttemptEvent(
  db: DbConnection,
  registry: Registry,
  attemptId: string,
  entry: DeliveryLogEntry,
): Promise<void> {
  const expectedVersion = await getStreamVersion(db, attemptId, entry.tenantId);
  await writeAttemptEvent(db, registry, attemptId, expectedVersion, entry);
}

// Single-shot terminal log (inline channels, skips, idempotency dups): a
// FRESH aggregate id is guaranteed version 0 — skip the getStreamVersion
// round-trip that appendAttemptEvent needs for its follow-up-event case.
export async function logAttempt(
  db: DbRunner,
  registry: Registry,
  entry: DeliveryLogEntry,
  // Chosen up front when the id is needed before the log write (a mail header of an inline send).
  attemptId: string = generateId(),
): Promise<string> {
  await writeAttemptEvent(db, registry, attemptId, 0, entry);
  return attemptId;
}
