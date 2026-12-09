import { createHash } from "node:crypto";
import { fetchOne, requireSystemDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable, isUniqueConstraintFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  PUSH_DEVICE_PLATFORMS,
  PUSH_DEVICE_SESSION_UNIQUE_CONSTRAINT,
  PUSH_DEVICE_TOKEN_LOCK_NAMESPACE,
  PUSH_DEVICE_TOKEN_MAX_LENGTH,
} from "../constants.ts";
import { pushDeviceExecutor, pushDeviceTable } from "../executor.ts";

type DeviceLookupRow = { readonly id: string; readonly version: number };

export const registerDeviceWrite = defineWriteHandler({
  name: "register-device",
  schema: z.object({
    platform: z.enum(PUSH_DEVICE_PLATFORMS),
    token: z.string().min(1).max(PUSH_DEVICE_TOKEN_MAX_LENGTH),
  }),
  access: {
    openToAll: {
      reason:
        "each signed-in user registers the push token of the device behind their own session; " +
        "userId and sessionId come from the caller's session, never from the payload",
      // The owner binding of entity access rules does not apply to a hand-written handler in a
      // systemScope feature, so the binding is stated here instead.
      personalData: "tenant-members",
    },
  },
  description:
    "Stores or replaces the push token of the calling user's current session, one device per session; use it after sign-in on a native app once the OS handed out a push token. Calls without a session (personal access tokens) are refused.",
  // The handler may delete the entry of another session that held the same token.
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const sessionId = event.user.sid;
    if (sessionId === undefined) {
      return failUnprocessable("push_device_requires_session", {
        hint: "Push devices belong to a session; sign in with a session instead of an access token.",
      });
    }
    const { platform, token } = event.payload;
    const tenantId = event.user.tenantId;
    const db = requireSystemDb(ctx, "channel-push").scopedTo(tenantId);

    const lookup = () => fetchOne<DeviceLookupRow>(db, pushDeviceTable, { tenantId, sessionId });
    const replace = (row: DeviceLookupRow) =>
      pushDeviceExecutor.update(
        { id: row.id, version: row.version, changes: { platform, token, tokenHash } },
        event.user,
        db,
      );

    const tokenHash = createHash("sha256").update(token).digest("hex");
    // Without the lock, two sessions registering the same token at once both miss the other's
    // uncommitted row and leave two devices behind.
    await db.advisoryXactLock(PUSH_DEVICE_TOKEN_LOCK_NAMESPACE, tokenHash);
    // One physical device belongs to one session: a device handed to another user must stop
    // receiving the previous user's notifications.
    const sameDevice = await selectMany<{ id: string; sessionId: string }>(db, pushDeviceTable, {
      tenantId,
      tokenHash,
    });
    for (const stale of sameDevice) {
      if (stale.sessionId === sessionId) continue;
      const removed = await pushDeviceExecutor.delete(
        { id: stale.id },
        createSystemUser(tenantId),
        db,
      );
      if (!removed.isSuccess) return removed;
    }

    const existing = await lookup();
    if (existing) return replace(existing);

    const created = await pushDeviceExecutor.create(
      { userId: event.user.id, sessionId, platform, token, tokenHash },
      event.user,
      db,
    );
    if (created.isSuccess) return created;
    if (!isUniqueConstraintFailure(created, PUSH_DEVICE_SESSION_UNIQUE_CONSTRAINT)) return created;

    const winner = await lookup();
    return winner ? replace(winner) : created;
  },
});
