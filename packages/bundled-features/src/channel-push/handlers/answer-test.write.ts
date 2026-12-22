import {
  requireSystemDb,
  scopeTenantDbToTenant,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { PUSH_TEST_ANSWERS } from "../constants.ts";
import { pushDeviceExecutor, pushDeviceTable } from "../executor.ts";
import { sessionIdsOfSamePhone } from "../own-device-sessions.ts";

type DeviceRow = {
  readonly id: string;
  readonly tenantId: TenantId;
  readonly version: number;
  readonly lastTestAt: unknown;
  readonly lastTestOutcome: string | null;
};

export const answerTestWrite = defineWriteHandler({
  name: "answer-test",
  schema: z.object({ result: z.enum(PUSH_TEST_ANSWERS) }),
  access: {
    openToAll: {
      reason:
        "the answer applies to the device behind the caller's own session only; the device row is found by the caller's own userId and session id, never by a payload field",
      personalData: "tenant-members",
    },
  },
  description:
    "Records whether the last test alarm rang, stayed silent or did not arrive on the calling device (`rang`, `silent`, `nothing`). Applies only to the device of the current session; refused when no test was sent to it.",
  handler: async (event, ctx) => {
    const sessionId = event.user.sid;
    if (sessionId === undefined) {
      return failUnprocessable("push_device_requires_session", {
        hint: "Test answers belong to a session; sign in with a session instead of an access token.",
      });
    }
    const { id: userId } = event.user;
    const db = requireSystemDb(ctx, "channel-push").acknowledgeCrossTenant(
      "a phone signed in to several administrations rings once and only one of its entries holds the result; the entries are found by the caller's own userId and session",
    );
    const [device] = await selectMany<DeviceRow>(
      db,
      pushDeviceTable,
      {
        userId,
        sessionId: { in: [...(await sessionIdsOfSamePhone(db, userId, sessionId))] },
        lastTestAt: { ne: null },
      },
      { orderBy: { col: "lastTestAt", direction: "desc" }, limit: 1 },
    );
    if (device === undefined || device.lastTestOutcome !== "accepted") {
      return failUnprocessable("push_test_not_sent", {
        hint: "No test alarm reached this device, so there is nothing to answer.",
      });
    }
    return pushDeviceExecutor.update(
      { id: device.id, version: device.version, changes: { lastTestAnswer: event.payload.result } },
      { ...event.user, tenantId: device.tenantId },
      scopeTenantDbToTenant(db, device.tenantId),
    );
  },
});
