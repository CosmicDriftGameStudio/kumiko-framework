import { fetchOne, requireSystemDb, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable, isUniqueConstraintFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  PUSH_DEVICE_NAME_MAX_LENGTH,
  PUSH_DEVICE_PERMISSIONS,
  PUSH_DEVICE_PLATFORMS,
  PUSH_DEVICE_SESSION_UNIQUE_CONSTRAINT,
  PUSH_DEVICE_TOKEN_MAX_LENGTH,
  type PushDevicePlatform,
} from "../constants.ts";
import { pushDeviceExecutor, pushDeviceTable } from "../executor.ts";
import { pushTokenHashOf } from "../token-hash.ts";
import { removeOtherOwnersOfToken } from "./remove-other-owners-of-token.ts";

type DeviceLookupRow = { readonly id: string; readonly version: number };

export const registerDeviceWrite = defineWriteHandler({
  name: "register-device",
  schema: z.object({
    platform: z.enum(PUSH_DEVICE_PLATFORMS),
    // Required with permission "granted" (or none, for apps from before). With "denied" it is only
    // used to clear the device from the person who had it before, and is never stored.
    token: z.string().min(1).max(PUSH_DEVICE_TOKEN_MAX_LENGTH).optional(),
    permission: z.enum(PUSH_DEVICE_PERMISSIONS).optional(),
    deviceName: z.string().trim().min(1).max(PUSH_DEVICE_NAME_MAX_LENGTH).optional(),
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
    "Stores or replaces the push state of the calling user's current session, one device per session; use it after sign-in on a native app: with `permission: granted` (or without a permission, for older apps) and the push token the OS handed out, or with `permission: denied` when notifications are off on the device, so the device list can say so (a token sent along with denied is never stored, it only removes the previous owner of the device). `deviceName` is the name the user gave the device. Calls without a session (personal access tokens) are refused.",
  // The handler may delete the entry of another session that held the same token.
  agent: { risk: "high" },
  handler: async (event, ctx) => {
    const sessionId = event.user.sid;
    if (sessionId === undefined) {
      return failUnprocessable("push_device_requires_session", {
        hint: "Push devices belong to a session; sign in with a session instead of an access token.",
      });
    }
    const { token } = event.payload;
    if (event.payload.permission !== "denied" && token === undefined) {
      return failUnprocessable("push_device_token_permission_mismatch", {
        hint: "Send the token with permission granted, or permission denied.",
      });
    }
    if (token !== undefined) {
      const failed = await removeOtherOwnersOfToken(ctx, event.user, pushTokenHashOf(token));
      if (failed !== null) return failed;
    }
    const tenantId = event.user.tenantId;
    const db = requireSystemDb(ctx, "channel-push").scopedTo(tenantId);
    return upsertSessionDevice(db, event.user, sessionId, deviceStateOf(event.payload));
  },
});

function deviceStateOf(payload: {
  readonly platform: PushDevicePlatform;
  readonly token?: string | undefined;
  readonly permission?: "granted" | "denied" | undefined;
  readonly deviceName?: string | undefined;
}) {
  const denied = payload.permission === "denied";
  const { token, deviceName } = payload;
  return {
    platform: payload.platform,
    permission: denied ? ("denied" as const) : ("granted" as const),
    token: denied ? null : (token ?? null),
    tokenHash: denied || token === undefined ? null : pushTokenHashOf(token),
    ...(deviceName !== undefined && { deviceName }),
  };
}

// Two registrations of one session can race; the loser of the unique constraint replaces the
// winner's row instead of failing.
async function upsertSessionDevice(
  db: TenantDb,
  user: SessionUser,
  sessionId: string,
  state: ReturnType<typeof deviceStateOf>,
) {
  const tenantId = user.tenantId;
  const lookup = () => fetchOne<DeviceLookupRow>(db, pushDeviceTable, { tenantId, sessionId });
  const replace = (row: DeviceLookupRow) =>
    pushDeviceExecutor.update({ id: row.id, version: row.version, changes: state }, user, db);

  const existing = await lookup();
  if (existing) return replace(existing);

  const created = await pushDeviceExecutor.create(
    { userId: user.id, sessionId, ...state },
    user,
    db,
  );
  if (created.isSuccess) return created;
  if (!isUniqueConstraintFailure(created, PUSH_DEVICE_SESSION_UNIQUE_CONSTRAINT)) return created;

  const winner = await lookup();
  return winner ? replace(winner) : created;
}
