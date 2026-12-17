import { fetchOne, requireSystemDb } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { PUSH_TEST_ANSWERS } from "../constants.ts";
import { pushDeviceExecutor, pushDeviceTable } from "../executor.ts";

type DeviceRow = { readonly id: string; readonly version: number; readonly lastTestAt: unknown };

export const answerTestWrite = defineWriteHandler({
  name: "answer-test",
  schema: z.object({ result: z.enum(PUSH_TEST_ANSWERS) }),
  access: {
    openToAll: {
      reason:
        "the answer applies to the device behind the caller's own session only; the device row is found by the session id of the caller, never by a payload field",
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
    const { tenantId } = event.user;
    const db = requireSystemDb(ctx, "channel-push").scopedTo(tenantId);
    const device = await fetchOne<DeviceRow>(db, pushDeviceTable, { tenantId, sessionId });
    if (device === undefined || device.lastTestAt == null) {
      return failUnprocessable("push_test_not_sent", {
        hint: "No test alarm reached this device, so there is nothing to answer.",
      });
    }
    return pushDeviceExecutor.update(
      { id: device.id, version: device.version, changes: { lastTestAnswer: event.payload.result } },
      event.user,
      db,
    );
  },
});
