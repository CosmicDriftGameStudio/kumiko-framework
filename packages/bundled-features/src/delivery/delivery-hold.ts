import { type DbRunner, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  type Registry,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { systemTenantReadRunner } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { COLLECTED_MAIL_NOTIFICATION } from "./constants.ts";
import { catalogEntryOf, overridesOptOut } from "./notification-catalog.ts";
import { deliveryAttemptsTable, deliveryHoldsTable } from "./tables.ts";

export type DeliveryHoldRow = {
  readonly id: string;
  readonly heldTenantId: string | null;
  readonly channel: string | null;
  readonly notificationType: string | null;
  readonly reason: string;
  readonly status: "active" | "released";
  readonly releaseMode: "send" | "discard" | null;
  readonly releasedAt: Temporal.Instant | null;
  readonly insertedAt: Temporal.Instant;
};

export type HeldMessage = {
  readonly tenantId: TenantId;
  readonly channel: string;
  readonly notificationType: string;
};

// An empty field holds everything of that kind.
function holdCovers(hold: DeliveryHoldRow, message: HeldMessage): boolean {
  return (
    (hold.heldTenantId === null || hold.heldTenantId === message.tenantId) &&
    (hold.channel === null || hold.channel === message.channel) &&
    (hold.notificationType === null || hold.notificationType === message.notificationType)
  );
}

// Codes and links of a single person (security) are never held. Without a catalog entry nothing
// says the message may wait, so only a hold that names the type reaches it.
export function holdAffects(
  registry: Registry,
  notificationType: string,
  hold: DeliveryHoldRow,
): boolean {
  // The collected mail carries other people's held content, so any hold that covers it applies.
  if (notificationType === COLLECTED_MAIL_NOTIFICATION) return true;
  const entry = catalogEntryOf(registry, notificationType);
  if (entry === undefined) return hold.notificationType === notificationType;
  return !overridesOptOut(entry);
}

function isHeldBy(registry: Registry, hold: DeliveryHoldRow, message: HeldMessage): boolean {
  return holdCovers(hold, message) && holdAffects(registry, message.notificationType, hold);
}

// Holds sit on the system tenant; row level security hides them from a connection bound to the
// message's own tenant.
export function selectActiveHolds(db: DbRunner): Promise<readonly DeliveryHoldRow[]> {
  return selectMany<DeliveryHoldRow>(systemTenantReadRunner(db), deliveryHoldsTable, {
    tenantId: SYSTEM_TENANT_ID,
    status: "active",
  });
}

export async function isHeldNow(
  db: DbRunner,
  registry: Registry,
  message: HeldMessage,
): Promise<boolean> {
  const holds = await selectActiveHolds(db);
  return holds.some((hold) => isHeldBy(registry, hold, message));
}

// A hold released with "discard" drops what waited while it was active: a message queued before
// the release that the hold covered does not go out afterwards.
export async function wasDiscardedByRelease(
  db: DbRunner,
  registry: Registry,
  message: HeldMessage,
  queuedAtEpochMs: number,
): Promise<boolean> {
  const released = await selectMany<DeliveryHoldRow>(
    systemTenantReadRunner(db),
    deliveryHoldsTable,
    {
      tenantId: SYSTEM_TENANT_ID,
      status: "released",
      releaseMode: "discard",
      releasedAt: { gt: Temporal.Instant.fromEpochMilliseconds(queuedAtEpochMs) },
    },
  );
  return released.some((hold) => isHeldBy(registry, hold, message));
}

function affectedTypes(registry: Registry, hold: DeliveryHoldRow): readonly string[] {
  const types: string[] = [];
  for (const type of registry.getAllNotifications().keys()) {
    if (hold.notificationType !== null && hold.notificationType !== type) continue;
    if (holdAffects(registry, type, hold)) types.push(type);
  }
  return types;
}

// Queued attempts the entry hits right now.
export async function countWaitingAttempts(
  db: Pick<TenantDb, "count">,
  registry: Registry,
  hold: DeliveryHoldRow,
): Promise<number> {
  const types = affectedTypes(registry, hold);
  if (types.length === 0) return 0;
  return db.count(deliveryAttemptsTable, {
    status: "queued",
    notificationType: { in: types },
    ...(hold.heldTenantId !== null && { tenantId: hold.heldTenantId }),
    ...(hold.channel !== null && { channel: hold.channel }),
  });
}
