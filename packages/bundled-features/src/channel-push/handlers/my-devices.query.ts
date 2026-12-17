import { requireSystemDb } from "@cosmicdrift/kumiko-framework/db";
import { definePagedQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { PUSH_NOTIFICATION_STATES } from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { activeMemberTenantIds } from "../../tenant/index.ts";
import { PUSH_DEVICE_PLATFORMS, PUSH_TEST_ANSWERS, PUSH_TEST_OUTCOMES } from "../constants.ts";
import { mergePhysicalDevices, ownDevicesOf } from "../own-devices.ts";

// Rows are hand-assembled from sessions and push devices; no IP, no token.
export const myDevicesQuery = definePagedQueryHandler({
  name: "my-devices",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user lists only their own devices; sessions and push devices are read by the caller's own userId",
    },
  },
  description:
    "Lists the calling user's own signed-in devices in every administration they belong to with name, kind (phone or tablet, browser), platform (ios, android, or null when unknown), whether it is the calling device, sign-in time, last activity, notification state (on, off on the device, unknown, not available here) and the last test alarm with its answer. The same phone signed in to several administrations is one row. Use it for the 'My devices' view; sign a device out with channel-push:write:sign-out-device.",
  unfilteredResult: {
    reason: "rows are assembled from sessions and push devices; no entity row is returned",
  },
  outputSchema: z.object({
    rows: z.array(
      z.object({
        sessionId: z.string(),
        name: z.string().nullable(),
        kind: z.enum(["phone_or_tablet", "browser"]),
        platform: z.enum(PUSH_DEVICE_PLATFORMS).nullable(),
        current: z.boolean(),
        signedInAt: z.unknown(),
        lastActiveAt: z.unknown(),
        notifications: z.enum(PUSH_NOTIFICATION_STATES),
        lastTest: z
          .object({
            at: z.unknown(),
            outcome: z.enum(PUSH_TEST_OUTCOMES).nullable(),
            answer: z.enum(PUSH_TEST_ANSWERS).nullable(),
            answerOpen: z.boolean(),
          })
          .nullable(),
      }),
    ),
    nextCursor: z.string().nullable(),
    // How many administrations the person belongs to; the list says "both" only when it is more than one.
    administrationCount: z.number().int(),
  }),
  handler: async (query, ctx) => {
    const db = requireSystemDb(ctx, "channel-push").acknowledgeCrossTenant(
      "a person lists their own devices in every administration they are signed in to; sessions and devices are read by the caller's own userId",
    );
    const devices = mergePhysicalDevices(
      await ownDevicesOf(db, query.user.id, "channel-push:my-devices"),
      query.user.sid,
    );
    const rows = devices.map(
      ({ deviceId: _deviceId, tokenHash: _tokenHash, sessionIds, ...device }) => ({
        ...device,
        current: query.user.sid !== undefined && sessionIds.includes(query.user.sid),
      }),
    );
    const ownDeviceFirst = [...rows].sort((a, b) => Number(b.current) - Number(a.current));
    const memberOf = await activeMemberTenantIds(db, query.user.id);
    return { rows: ownDeviceFirst, nextCursor: null, administrationCount: memberOf.size };
  },
});
