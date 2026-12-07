import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { ChannelContext, ChannelMessage, DeliveryChannel } from "../delivery/index.ts";
import { liveSessionIds } from "../sessions/index.ts";
import { decryptStoredPii } from "../shared/index.ts";
import { pushDeviceTable } from "./executor.ts";
import type { PushTransport } from "./types.ts";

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
      await transport.send({
        token: address,
        title: message.title,
        body: message.body,
        data: message.data,
      });
      return { status: "sent", address };
    },
  };
}

// Devices of sessions that were revoked or ran out stay stored but are never delivered to.
async function liveDevicesOf(
  userId: string,
  ctx: ChannelContext,
): Promise<readonly { token: string }[]> {
  const rows = await selectMany<{ token: string; sessionId: string }>(ctx.db, pushDeviceTable, {
    tenantId: ctx.tenantId,
    userId,
  });
  const live = await liveSessionIds(
    ctx.db,
    rows.map((row) => row.sessionId),
  );
  return rows.filter((row) => live.has(row.sessionId));
}

async function deviceTokensOf(userId: string, ctx: ChannelContext): Promise<readonly string[]> {
  const devices = await liveDevicesOf(userId, ctx);
  const tokens = await Promise.all(
    devices.map((device) => decryptStoredPii(device.token, "token", "channel-push:send")),
  );
  return tokens.filter((token) => token !== PII_ERASED_SENTINEL);
}

async function sendReachesDevice(
  transport: PushTransport,
  token: string,
  message: ChannelMessage,
): Promise<boolean> {
  try {
    await transport.send({ token, title: message.title, body: message.body, data: message.data });
    return true;
  } catch {
    // The error may quote the token; nothing about it is logged or stored.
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
      const tokens = await deviceTokensOf(address, ctx);
      if (tokens.length === 0) return { status: "skipped", error: "no_address" };
      const outcomes = await Promise.all(
        tokens.map((token) => sendReachesDevice(transport, token, message)),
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
