import {
  requireSystemDb,
  scopeTenantDbToTenant,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type HandlerContext,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { PUSH_DEVICE_TOKEN_LOCK_NAMESPACE } from "../constants.ts";
import { pushDeviceExecutor, pushDeviceTable } from "../executor.ts";

type StoredDevice = {
  readonly id: string;
  readonly sessionId: string;
  readonly userId: string;
  readonly tenantId: TenantId;
};

// The same person signed in to a second administration on this device keeps both entries;
// delivery sends to one of them. Anyone else, in any tenant, loses the device.
function mustLoseDevice(stored: StoredDevice, user: SessionUser): boolean {
  if (stored.sessionId === user.sid) return false;
  return stored.tenantId === user.tenantId || stored.userId !== user.id;
}

// One physical device belongs to one session: a device handed to another user, in whichever
// tenant they sign in, must stop receiving the previous user's notifications. Every entry with
// this token goes, each removed in its own tenant. Returns the first failure, or null.
export async function removeOtherOwnersOfToken(
  ctx: HandlerContext,
  user: SessionUser,
  tokenHash: string,
): Promise<WriteFailure | null> {
  const systemDb = requireSystemDb(ctx, "channel-push");
  const everyTenantDb = systemDb.acknowledgeCrossTenant(
    "one physical device token may be held by sessions of other tenants after the device changed hands; entries are found by the token hash and each is removed in its own tenant",
  );
  // Without the lock, two sessions registering the same token at once both miss the other's
  // uncommitted row and leave two devices behind. Keyed by the token alone: the two sessions may
  // belong to different tenants.
  await everyTenantDb.advisoryXactLockByKey(PUSH_DEVICE_TOKEN_LOCK_NAMESPACE, tokenHash);
  const sameDevice = await selectMany<StoredDevice>(everyTenantDb, pushDeviceTable, { tokenHash });
  for (const stored of sameDevice) {
    if (!mustLoseDevice(stored, user)) continue;
    const removed = await pushDeviceExecutor.delete(
      { id: stored.id },
      createSystemUser(stored.tenantId),
      scopeTenantDbToTenant(everyTenantDb, stored.tenantId),
    );
    if (!removed.isSuccess) return removed;
  }
  return null;
}
