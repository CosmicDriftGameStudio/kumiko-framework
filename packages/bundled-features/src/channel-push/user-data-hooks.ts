// EXT_USER_DATA hooks for the push-device entity (GDPR Art. 20 export / Art. 17 erasure).

import { WritePurposes } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { decryptStoredPii } from "../shared/index.ts";
import { pushDeviceExecutor, pushDeviceTable } from "./executor.ts";

async function decryptOptional(value: unknown, field: string): Promise<string | null> {
  if (typeof value !== "string" || value === "") return null;
  return decryptStoredPii(value, field, "channel-push:export");
}

export const pushDeviceExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany(pushDeviceTable, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
  if (rows.length === 0) return null;
  const exported = await Promise.all(
    rows.map(async (row) => ({
      platform: row["platform"],
      // A device with notifications off has no token and may carry no name.
      token: await decryptOptional(row["token"], "token"),
      deviceName: await decryptOptional(row["deviceName"], "deviceName"),
      permission: row["permission"] ?? "granted",
      lastTestAt: row["lastTestAt"] ?? null,
      lastTestOutcome: row["lastTestOutcome"] ?? null,
      lastTestAnswer: row["lastTestAnswer"] ?? null,
      insertedAt: row["insertedAt"],
    })),
  );
  return { entity: "push-device", rows: exported };
};

export const pushDeviceDeleteHook: UserDataDeleteHook = async (ctx) => {
  const rows = await ctx.db.selectMany<{ id: string }>(pushDeviceTable, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
  const systemUser = createSystemUser(ctx.tenantId);
  const failures: string[] = [];
  for (const row of rows) {
    const result = await pushDeviceExecutor.delete({ id: row.id }, systemUser, ctx.db, {
      writePurpose: WritePurposes.erasure,
    });
    if (!result.isSuccess) failures.push(`${row.id}: ${result.error.message}`);
  }
  // Throwing rolls back the user's forget sub-transaction so the next run retries.
  if (failures.length > 0) {
    throw new Error(`[channel-push-user-data] failed to delete device(s): ${failures.join(", ")}`);
  }
};
