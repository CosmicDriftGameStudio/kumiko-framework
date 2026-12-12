import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { errorKindOf } from "@cosmicdrift/kumiko-framework/logging";
import type { ChannelContext, ChannelMessage, DeliveryChannel } from "../delivery/index.ts";
import { liveSessionIds } from "../sessions/index.ts";
import { decryptStoredPii } from "../shared/index.ts";
import { pushDeviceTable } from "./executor.ts";
import { isPushPermanentError, type PushTransport } from "./types.ts";

export type PushChannelOptions = {
  readonly transport: PushTransport;
  // Maps a user to one device token you manage yourself. Without it the channel sends to every
  // push device the user registered through `channel-push:write:register-device`.
  readonly resolveToken?: (
    userId: string,
    ctx: Pick<ChannelContext, "db" | "tenantId">,
  ) => Promise<string | null>;
};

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

async function sendReachesDevice(
  transport: PushTransport,
  device: DeliverableDevice,
  message: ChannelMessage,
  ctx: ChannelContext,
): Promise<boolean> {
  try {
    await transport.send({
      token: device.token,
      title: message.title,
      body: message.body,
      data: message.data,
    });
    return true;
  } catch (err) {
    // The error text may quote the token, so only its kind is logged, never the message.
    ctx.log?.warn(`push device send failed: ${errorKindOf(err)}`, {
      deviceId: device.id,
      platform: device.platform,
      notificationType: message.notificationType,
    });
    return false;
  }
}

function createDeviceChannel(transport: PushTransport): DeliveryChannel {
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
      const outcomes = await Promise.all(
        devices.map((device) => sendReachesDevice(transport, device, message, ctx)),
      );
      return outcomes.some(Boolean)
        ? { status: "sent", address }
        : { status: "failed", error: "send_failed", address };
    },
  };
}

export function createPushChannel(options: PushChannelOptions): DeliveryChannel {
  return options.resolveToken === undefined
    ? createDeviceChannel(options.transport)
    : createResolvedTokenChannel(options.transport, options.resolveToken);
}
