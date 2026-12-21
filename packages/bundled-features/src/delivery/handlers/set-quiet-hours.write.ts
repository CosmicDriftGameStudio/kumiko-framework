import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { QUIET_HOURS_TIME_PATTERN } from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { readQuietHours } from "../quiet-hours.ts";
import { deliveryQuietHoursEntity, deliveryQuietHoursTable } from "../tables.ts";

const executor = createEventStoreExecutor(deliveryQuietHoursTable, deliveryQuietHoursEntity, {
  entityName: "delivery-quiet-hours",
});

const QUIET_HOURS_CROSS_TENANT_REASON =
  "quiet hours follow the person across tenants and are stored on the system tenant; " +
  "every access is filtered by the caller's own userId";

const wallClockTime = z.string().regex(QUIET_HOURS_TIME_PATTERN);

export const setQuietHoursWrite = defineWriteHandler({
  name: "setQuietHours",
  schema: z
    .object({
      enabled: z.boolean(),
      from: wallClockTime.optional(),
      to: wallClockTime.optional(),
    })
    .refine(({ enabled, from, to }) => !enabled || (from !== undefined && to !== undefined), {
      path: ["from"],
    })
    // Equal times would be either no window or a whole day; neither is a quiet hour.
    .refine(({ enabled, from, to }) => !enabled || from !== to, { path: ["to"] }),
  access: {
    openToAll: {
      reason:
        "each signed-in user sets only their own quiet hours; the userId comes from the session, " +
        "never from the payload",
    },
  },
  description:
    "Sets or switches off the calling user's own quiet hours (from and to as HH:MM in their time zone). Non-urgent messages wait until the end of that window; alarms and security messages still arrive at once.",
  // Switching off hard-deletes the row (entity has no softDelete).
  agent: { risk: "high" },
  systemScope: true,
  handler: async (event, ctx): Promise<WriteResult<{ readonly enabled: boolean }>> => {
    const { enabled, from, to } = event.payload;
    const db = ctx.systemDb.acknowledgeCrossTenant(QUIET_HOURS_CROSS_TENANT_REASON);
    const system = createSystemUser(SYSTEM_TENANT_ID);
    const existing = await readQuietHours(db, event.user.id);
    if (!enabled) {
      if (existing !== undefined) {
        const removed = await executor.delete({ id: existing.id }, system, db);
        if (!removed.isSuccess) return removed;
      }
      return { isSuccess: true, data: { enabled } };
    }
    const window = { startTime: from, endTime: to };
    const saved =
      existing === undefined
        ? await executor.create({ id: generateId(), userId: event.user.id, ...window }, system, db)
        : await executor.update({ id: existing.id, changes: window }, system, db, {
            skipOptimisticLock: true,
          });
    if (!saved.isSuccess) return saved;
    return { isSuccess: true, data: { enabled } };
  },
});
