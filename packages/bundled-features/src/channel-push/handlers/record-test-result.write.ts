import { fetchOne, requireSystemDb } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { PUSH_TEST_OUTCOMES } from "../constants.ts";
import { pushDeviceExecutor, pushDeviceTable } from "../executor.ts";

export const recordTestResultWrite = defineWriteHandler({
  name: "record-test-result",
  schema: z.object({
    deviceId: z.uuid(),
    outcome: z.enum(PUSH_TEST_OUTCOMES),
    atMs: z.number().int(),
  }),
  access: { roles: [SYSTEM_ROLE] },
  description:
    "Stores when a test alarm went to a device and whether Apple or Google accepted it, and clears the person's earlier answer; the test alarm job of channel-push calls it per device in the device's tenant.",
  agent: { risk: "low" },
  handler: async (event, ctx) => {
    const { tenantId } = event.user;
    const db = requireSystemDb(ctx, "channel-push").scopedTo(tenantId);
    const device = await fetchOne<{ id: string; version: number }>(db, pushDeviceTable, {
      tenantId,
      id: event.payload.deviceId,
    });
    // skip: the device signed out between the send and now
    if (device === undefined) return { isSuccess: true as const, data: { recorded: false } };
    const result = await pushDeviceExecutor.update(
      {
        id: device.id,
        version: device.version,
        changes: {
          lastTestAt: Temporal.Instant.fromEpochMilliseconds(event.payload.atMs),
          lastTestOutcome: event.payload.outcome,
          lastTestAnswer: null,
        },
      },
      event.user,
      db,
    );
    return result.isSuccess ? { isSuccess: true as const, data: { recorded: true } } : result;
  },
});
