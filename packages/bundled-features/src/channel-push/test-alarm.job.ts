import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { scopeTenantDbToTenant, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type JobContext,
  type JobHandlerFn,
} from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { errorKindOf } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import { isDeliveryChannelStopped } from "../delivery/index.ts";
import { liveSessionIds } from "../sessions/index.ts";
import { acknowledgedSystemDb, decryptStoredPii } from "../shared/index.ts";
import { activeMemberTenantIds } from "../tenant/index.ts";
import {
  PUSH_CHANNEL_NAME,
  PUSH_TEST_BODY_KEY,
  PUSH_TEST_MAX_LATENESS_MS,
  PUSH_TEST_TITLE_KEY,
  PushDeviceHandlers,
  type PushTestOutcome,
} from "./constants.ts";
import { pushDeviceTable } from "./executor.ts";
import { removeDeviceInItsTenant } from "./push-channel.ts";
import { DEVICE_NOT_REGISTERED_CODE, isPushPermanentError, type PushTransport } from "./types.ts";

const payloadSchema = z.object({
  userId: z.string().min(1),
  locale: z.string().min(2).max(35),
  sendAtMs: z.number().int(),
});

const CROSS_TENANT_REASON =
  "the test alarm job runs without a tenant of its own; it reads only the devices of the one person named by the handler that scheduled it, in every tenant where that device is still signed in";

const TEST_TIME_TO_LIVE_SECONDS = 60;

type TestDevice = {
  readonly id: string;
  readonly tenantId: Parameters<typeof createSystemUser>[0];
  readonly sessionId: string;
  readonly platform: "ios" | "android";
  readonly token: string | null;
  readonly tokenHash: string | null;
  readonly permission: string | null;
};

async function sendOne(
  transport: PushTransport,
  device: TestDevice,
  token: string,
  text: { readonly title: string; readonly body: string },
  sound: boolean,
  db: TenantDb,
  log: JobContext["obs"]["log"],
): Promise<Extract<PushTestOutcome, "accepted" | "rejected">> {
  try {
    await transport.send({
      token,
      title: text.title,
      body: text.body,
      data: undefined,
      platform: device.platform,
      sound,
      timeToLiveSeconds: TEST_TIME_TO_LIVE_SECONDS,
    });
    return "accepted";
  } catch (err) {
    // The error text may quote the token, so only its kind is logged, never the message.
    log.warn(`push test send failed: ${errorKindOf(err)}`, {
      deviceId: device.id,
      platform: device.platform,
    });
    if (isPushPermanentError(err) && err.message === DEVICE_NOT_REGISTERED_CODE) {
      await removeDeviceInItsTenant(scopeTenantDbToTenant(db, device.tenantId), log, {
        id: device.id,
        tenantId: device.tenantId,
        token,
      });
    }
    return "rejected";
  }
}

function canReceiveTest(
  device: TestDevice,
  live: ReadonlySet<string>,
): device is TestDevice & { readonly token: string } {
  return (
    live.has(device.sessionId) &&
    device.permission !== "denied" &&
    device.token !== null &&
    device.token !== ""
  );
}

// Waits by deferring, so the 10 seconds survive a restart and nothing sits in a timer. The device
// list is read when the time has come: a device that signed out meanwhile gets nothing.
export function createTestAlarmJob(options: {
  readonly transport: PushTransport;
  readonly testSound: boolean;
}): JobHandlerFn {
  return async (payload, ctx) => {
    const parsed = payloadSchema.safeParse(payload);
    // skip: not a payload this job scheduled
    if (!parsed.success) return undefined;
    const { userId, locale, sendAtMs } = parsed.data;
    const waitMs = sendAtMs - ctx.tz.now().epochMilliseconds;
    if (waitMs > 0 && ctx.canDefer) return ctx.defer(waitMs);

    const db: TenantDb = acknowledgedSystemDb(ctx, "channel-push", CROSS_TENANT_REASON);
    const memberOf = await activeMemberTenantIds(db, userId);
    const rows = (await db.selectMany<TestDevice>(pushDeviceTable, { userId })).filter((row) =>
      memberOf.has(row.tenantId),
    );
    const live = await liveSessionIds(
      db,
      rows.map((row) => row.sessionId),
    );
    const tooLate = ctx.tz.now().epochMilliseconds - sendAtMs > PUSH_TEST_MAX_LATENESS_MS;
    const sentTokens = new Set<string>();
    const i18n = createDeclaredI18n(ctx.registry);
    const text = {
      title: i18n.t(PUSH_TEST_TITLE_KEY, locale),
      body: i18n.t(PUSH_TEST_BODY_KEY, locale),
    };

    for (const device of rows) {
      if (!canReceiveTest(device, live)) continue;
      // No test outcome says "held back by the operator", and "rejected" would blame the device.
      if (
        await isDeliveryChannelStopped(ctx.services.extensions, device.tenantId, PUSH_CHANNEL_NAME)
      ) {
        continue;
      }
      // The same phone signed in to two administrations rings once.
      if (device.tokenHash !== null) {
        if (sentTokens.has(device.tokenHash)) continue;
        sentTokens.add(device.tokenHash);
      }
      const token = await decryptStoredPii(device.token, "token", "channel-push:test");
      if (token === PII_ERASED_SENTINEL) continue;
      const outcome = tooLate
        ? "too_late"
        : await sendOne(options.transport, device, token, text, options.testSound, db, ctx.obs.log);
      const result = await ctx.dispatch.writeAs(
        createSystemUser(device.tenantId),
        PushDeviceHandlers.recordTestResult,
        { deviceId: device.id, outcome, atMs: ctx.tz.now().epochMilliseconds },
      );
      if (!result.isSuccess) {
        ctx.obs.log.warn("push test result not stored", {
          deviceId: device.id,
        });
      }
    }
    return undefined;
  };
}
