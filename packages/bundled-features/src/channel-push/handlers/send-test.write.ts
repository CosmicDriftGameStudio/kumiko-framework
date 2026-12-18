import { requireSystemDb } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { activeMemberTenantIds } from "../../tenant/index.ts";
import { PUSH_TEST_DELAY_SECONDS, PUSH_TEST_JOB, PUSH_TEST_RATE_LIMIT } from "../constants.ts";
import { mergePhysicalDevices, ownDevicesOf, testSkipReasonOf } from "../own-devices.ts";

// The test never goes through the notification catalog: its text is fixed and it can only reach the
// caller's own devices, because the recipient is the caller and nothing in the payload names one.
export const sendTestWrite = defineWriteHandler({
  name: "send-test",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user sends a test alarm to their own devices only; the recipient is the caller's own userId, never a payload field",
    },
  },
  rateLimit: {
    per: "user+handler",
    limit: PUSH_TEST_RATE_LIMIT.max,
    windowSeconds: PUSH_TEST_RATE_LIMIT.windowSeconds,
  },
  description:
    "Sends a test notification to every own device in every administration that can receive one after 10 seconds, and answers at once which devices it goes to and which not and why (notifications off on the device, no token reported yet, browser). At most 5 per 10 minutes. The person answers afterwards per device with channel-push:write:answer-test.",
  agent: { risk: "low" },
  handler: async (event, ctx) => {
    const { id: userId } = event.user;
    const db = requireSystemDb(ctx, "channel-push").acknowledgeCrossTenant(
      "the test alarm goes to the caller's own devices in every administration they are signed in to; sessions and devices are read by the caller's own userId",
    );
    const memberOf = await activeMemberTenantIds(db, userId);
    const reachable = (await ownDevicesOf(db, userId, "channel-push:send-test")).filter((device) =>
      memberOf.has(device.tenantId),
    );
    const devices = mergePhysicalDevices(reachable, event.user.sid);
    const goesTo = devices.filter((device) => testSkipReasonOf(device) === undefined);
    const notSent = devices.flatMap((device) => {
      const reason = testSkipReasonOf(device);
      return reason === undefined ? [] : [{ ...device, reason }];
    });
    const sendAt = ctx.tz.now().add({ seconds: PUSH_TEST_DELAY_SECONDS });
    if (goesTo.length > 0) {
      const runner = ctx.services.jobRunner;
      if (runner?.dispatch === undefined) {
        return failUnprocessable("push_test_unavailable", {
          hint: "No job runner is wired, so the test alarm cannot be scheduled.",
        });
      }
      await runner.dispatch(
        PUSH_TEST_JOB,
        { userId, locale: ctx.locale, sendAtMs: sendAt.epochMilliseconds },
        { jobId: `push-test:${userId}:${sendAt.epochMilliseconds}` },
      );
    }
    const brief = (device: (typeof devices)[number]) => ({
      sessionId: device.sessionId,
      name: device.name,
      kind: device.kind,
      current: event.user.sid !== undefined && device.sessionIds.includes(event.user.sid),
    });
    return {
      isSuccess: true as const,
      data: {
        sendsAt: sendAt.toString(),
        delaySeconds: PUSH_TEST_DELAY_SECONDS,
        goesTo: goesTo.map(brief),
        notSent: notSent.map((device) => ({ ...brief(device), reason: device.reason })),
      },
    };
  },
});
