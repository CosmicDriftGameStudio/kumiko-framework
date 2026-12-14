import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { errorKindOf } from "@cosmicdrift/kumiko-framework/logging";
import type { ChannelContext, ChannelMessage, DeliveryChannel } from "../delivery/index.ts";
import { liveSessionIds } from "../sessions/index.ts";
import { decryptStoredPii } from "../shared/index.ts";
import { isPushDevicePlatform } from "./constants.ts";
import { pushDeviceExecutor, pushDeviceTable } from "./executor.ts";
import { DEVICE_NOT_REGISTERED_CODE, isPushPermanentError, type PushTransport } from "./types.ts";

export type PushChannelOptions = {
  readonly transport: PushTransport;
  // Maps a user to one device token you manage yourself. Without it the channel sends to every
  // push device the user registered through `channel-push:write:register-device`.
  readonly resolveToken?: (
    userId: string,
    ctx: Pick<ChannelContext, "db" | "tenantId">,
  ) => Promise<string | null>;
  // Waits before a device that missed a notification another device already got is tried again.
  readonly retryDelaysMs?: readonly number[];
};

const DEFAULT_RETRY_DELAYS_MS = [2_000, 10_000] as const;

function createResolvedTokenChannel(
  transport: PushTransport,
  resolveToken: NonNullable<PushChannelOptions["resolveToken"]>,
): DeliveryChannel {
  return {
    name: "push",
    mode: "queued",

    async resolve(userId, ctx) {
      return resolveToken(userId, ctx);
    },

    async send(address, message) {
      try {
        await transport.send({
          token: address,
          title: message.title,
          body: message.body,
          data: message.data,
          notificationType: message.notificationType,
        });
      } catch (err) {
        // A returned failure ends the job; a throw would have it retried three times for nothing.
        if (isPushPermanentError(err)) return { status: "failed", error: "send_failed", address };
        throw err;
      }
      return { status: "sent", address };
    },
  };
}

// Devices of sessions that were revoked or ran out stay stored but are never delivered to.
type LiveDevice = {
  readonly id: string;
  readonly platform: string;
  readonly token: string;
  readonly sessionId: string;
};

async function liveDevicesOf(userId: string, ctx: ChannelContext): Promise<readonly LiveDevice[]> {
  const rows = await selectMany<LiveDevice>(ctx.db, pushDeviceTable, {
    tenantId: ctx.tenantId,
    userId,
  });
  const live = await liveSessionIds(
    ctx.db,
    rows.map((row) => row.sessionId),
  );
  return rows.filter((row) => live.has(row.sessionId));
}

type DeliverableDevice = { readonly id: string; readonly platform: string; readonly token: string };

async function deliverableDevicesOf(
  userId: string,
  ctx: ChannelContext,
): Promise<readonly DeliverableDevice[]> {
  const devices = await liveDevicesOf(userId, ctx);
  const decrypted = await Promise.all(
    devices.map(async (device) => ({
      id: device.id,
      platform: device.platform,
      token: await decryptStoredPii(device.token, "token", "channel-push:send"),
    })),
  );
  return decrypted.filter((device) => device.token !== PII_ERASED_SENTINEL);
}

type DeviceOutcome = "reached" | "permanent_failure" | "transient_failure";

async function removeUnregisteredDevice(
  device: DeliverableDevice,
  ctx: ChannelContext,
): Promise<void> {
  try {
    const result = await pushDeviceExecutor.delete(
      { id: device.id },
      createSystemUser(ctx.tenantId),
      ctx.db,
    );
    if (!result.isSuccess) throw new Error(result.error.message);
  } catch (err) {
    ctx.log?.warn(`push device removal failed: ${errorKindOf(err)}`, { deviceId: device.id });
  }
}

async function sendToDevice(
  transport: PushTransport,
  device: DeliverableDevice,
  message: ChannelMessage,
  ctx: ChannelContext,
): Promise<DeviceOutcome> {
  try {
    await transport.send({
      token: device.token,
      title: message.title,
      body: message.body,
      data: message.data,
      notificationType: message.notificationType,
      ...(isPushDevicePlatform(device.platform) && { platform: device.platform }),
    });
    return "reached";
  } catch (err) {
    // The error text may quote the token, so only its kind is logged, never the message.
    ctx.log?.warn(`push device send failed: ${errorKindOf(err)}`, {
      deviceId: device.id,
      platform: device.platform,
      notificationType: message.notificationType,
    });
    if (!isPushPermanentError(err)) return "transient_failure";
    if (err.message === DEVICE_NOT_REGISTERED_CODE) await removeUnregisteredDevice(device, ctx);
    return "permanent_failure";
  }
}

// Retrying the whole job would repeat the notification on the devices that already have it.
async function retryMissedDevices(
  missed: readonly DeliverableDevice[],
  delaysMs: readonly number[],
  send: (device: DeliverableDevice) => Promise<DeviceOutcome>,
): Promise<void> {
  let remaining = missed;
  for (const delayMs of delaysMs) {
    // skip: every device has the notification or refused it for good
    if (remaining.length === 0) return;
    await Bun.sleep(delayMs);
    const outcomes = await Promise.all(remaining.map(send));
    remaining = remaining.filter((_, index) => outcomes[index] === "transient_failure");
  }
}

function createDeviceChannel(
  transport: PushTransport,
  retryDelaysMs: readonly number[],
): DeliveryChannel {
  return {
    name: "push",
    mode: "queued",

    async resolve(userId, ctx) {
      const devices = await liveDevicesOf(userId, ctx);
      return devices.length > 0 ? userId : null;
    },

    async send(address, message, ctx) {
      const devices = await deliverableDevicesOf(address, ctx);
      if (devices.length === 0) return { status: "skipped", error: "no_address" };
      const send = (device: DeliverableDevice) => sendToDevice(transport, device, message, ctx);
      const outcomes = await Promise.all(devices.map(send));
      if (outcomes.includes("reached")) {
        const missed = devices.filter((_, index) => outcomes[index] === "transient_failure");
        await retryMissedDevices(missed, retryDelaysMs, send);
        return { status: "sent", address };
      }
      // Nothing arrived and a retry may still help: throwing makes the delivery job try again.
      if (outcomes.includes("transient_failure")) throw new Error("send_failed");
      return { status: "failed", error: "send_failed", address };
    },
  };
}

export function createPushChannel(options: PushChannelOptions): DeliveryChannel {
  return options.resolveToken === undefined
    ? createDeviceChannel(options.transport, options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS)
    : createResolvedTokenChannel(options.transport, options.resolveToken);
}
