import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { scopeTenantDbToTenant, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { errorKindOf } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import { PUSH_DATA_KEY, targetOfNotificationData } from "../channel-in-app/index.ts";
import {
  type ChannelContext,
  type ChannelMessage,
  catalogEntryOf,
  type DeliveryChannel,
} from "../delivery/index.ts";
import { liveSessionIds } from "../sessions/index.ts";
import { decryptStoredPii } from "../shared/index.ts";
import { activeMemberTenantIds } from "../tenant/index.ts";
import { isPushDevicePlatform } from "./constants.ts";
import { pushDeviceExecutor, pushDeviceTable } from "./executor.ts";
import { pushCollapseKeyOf, pushTokenHashOf } from "./token-hash.ts";
import {
  DEVICE_NOT_REGISTERED_CODE,
  isPushPermanentError,
  type PushMessage,
  type PushTransport,
} from "./types.ts";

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
  // Whether the test alarm of `channel-push:write:send-test` rings. Off by default: a test that
  // makes noise is the choice of the app, since people may try it in a meeting or at night.
  readonly testSound?: boolean;
};

const DEFAULT_RETRY_DELAYS_MS = [2_000, 10_000] as const;

type PushContent = Omit<PushMessage, "token" | "platform">;

function remainingSeconds(timeToLiveSeconds: number, queuedAtEpochMs: number | undefined): number {
  if (queuedAtEpochMs === undefined) return timeToLiveSeconds;
  const waitedSeconds = (Date.now() - queuedAtEpochMs) / 1000;
  return Math.min(timeToLiveSeconds, Math.max(1, Math.ceil(timeToLiveSeconds - waitedSeconds)));
}

const pushDataSchema = z.record(z.string(), z.unknown());

// A catalog message carries the lock screen text, the link and what the app put under `pushData`:
// any other name or amount in `data` would reach Apple and Google. `target` and `tenantId` are
// the channel's own fields.
function catalogPushData(data: ChannelMessage["data"]): PushContent["data"] {
  const named = pushDataSchema.safeParse(data?.[PUSH_DATA_KEY]);
  const { target: _target, tenantId: _tenantId, ...own } = named.success ? named.data : {};
  const target = targetOfNotificationData(data);
  const payload = target === null ? own : { ...own, target };
  return Object.keys(payload).length === 0 ? undefined : payload;
}

function pushContentOf(
  message: ChannelMessage,
  ctx: Pick<ChannelContext, "registry" | "tenantId" | "queuedAtEpochMs" | "subjectKey">,
): PushContent {
  const content = pushContentWithoutCollapseKey(message, ctx);
  return ctx.subjectKey === undefined
    ? content
    : { ...content, collapseKey: pushCollapseKeyOf(ctx.tenantId, ctx.subjectKey) };
}

function pushContentWithoutCollapseKey(
  message: ChannelMessage,
  ctx: Pick<ChannelContext, "registry" | "queuedAtEpochMs">,
): PushContent {
  const entry = catalogEntryOf(ctx.registry, message.notificationType);
  if (entry === undefined) {
    return {
      title: message.title,
      body: message.body,
      data: message.data,
      notificationType: message.notificationType,
    };
  }
  return {
    title: message.title,
    body: message.body,
    data: catalogPushData(message.data),
    notificationType: message.notificationType,
    sound: entry.sound === true,
    timeToLiveSeconds: remainingSeconds(entry.timeToLiveMinutes * 60, ctx.queuedAtEpochMs),
  };
}

// A device signed in to another tenant gets the message's tenant next to the target, so the app can
// tell that the target is not in the tenant it is signed in to.
function pushContentForDevice(
  message: ChannelMessage,
  device: DeliverableDevice,
  ctx: Pick<ChannelContext, "registry" | "tenantId" | "queuedAtEpochMs" | "subjectKey">,
): PushContent {
  const content = pushContentOf(message, ctx);
  if (device.tenantId === ctx.tenantId) return content;
  return { ...content, data: { ...content.data, tenantId: ctx.tenantId } };
}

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

    async send(address, message, ctx) {
      try {
        await transport.send({ token: address, ...pushContentOf(message, ctx) });
      } catch (err) {
        // A returned failure ends the job; a throw would have it retried three times for nothing.
        if (isPushPermanentError(err)) return { status: "failed", error: "send_failed", address };
        throw err;
      }
      return { status: "sent", address };
    },
  };
}

const CROSS_TENANT_REASON =
  "push reaches one recipient's own devices in every administration they belong to; rows are filtered by the recipient's userId and by their active memberships";

// Devices of sessions that were revoked or ran out stay stored but are never delivered to.
type LiveDevice = {
  readonly id: string;
  readonly tenantId: TenantId;
  readonly platform: string;
  readonly token: string | null;
  readonly tokenHash: string | null;
  readonly sessionId: string;
  readonly permission: string | null;
};

// Everything below hangs on the recipient's userId, never on an input: a foreign person's devices
// cannot be reached, and a device signed in to another tenant needs an active membership in both.
// Without a cross-tenant reader (a hand-built context) only the message tenant's devices are read.
async function liveDevicesOf(userId: string, ctx: ChannelContext): Promise<readonly LiveDevice[]> {
  const db = ctx.systemDb?.acknowledgeCrossTenant(CROSS_TENANT_REASON) ?? ctx.db;
  const crossTenant = ctx.systemDb !== undefined;
  const rows = await selectMany<LiveDevice>(
    db,
    pushDeviceTable,
    crossTenant ? { userId } : { tenantId: ctx.tenantId, userId },
  );
  if (rows.length === 0) return [];
  const live = await liveSessionIds(
    db,
    rows.map((row) => row.sessionId),
  );
  const liveRows = rows.filter((row) => live.has(row.sessionId));
  if (liveRows.every((row) => row.tenantId === ctx.tenantId)) return liveRows;
  const memberOf = await activeMemberTenantIds(db, userId);
  return liveRows.filter(
    (row) =>
      row.tenantId === ctx.tenantId || (memberOf.has(ctx.tenantId) && memberOf.has(row.tenantId)),
  );
}

// A device with notifications off on the device has no token and is skipped.
function canReceive(device: LiveDevice): boolean {
  return device.permission !== "denied" && device.token !== null && device.token !== "";
}

type DeliverableDevice = {
  readonly id: string;
  readonly tenantId: TenantId;
  readonly platform: string;
  readonly token: string;
};

// The same physical device may be signed in to several tenants: it gets the message once, and a
// row of the message's own tenant wins so the tap needs no switch.
function onePerDevice(devices: readonly LiveDevice[], messageTenantId: string): LiveDevice[] {
  const byHash = new Map<string, LiveDevice>();
  for (const device of devices) {
    const key = device.tokenHash ?? device.id;
    const kept = byHash.get(key);
    if (
      kept === undefined ||
      (device.tenantId === messageTenantId && kept.tenantId !== messageTenantId)
    ) {
      byHash.set(key, device);
    }
  }
  return [...byHash.values()];
}

// Only catalog messages reach devices signed in to another tenant: they carry the tenant for the
// tap, while other messages would open a record of the wrong tenant.
async function deliverableDevicesOf(
  userId: string,
  notificationType: string,
  ctx: ChannelContext,
): Promise<readonly DeliverableDevice[]> {
  const live = await liveDevicesOf(userId, ctx);
  const everyTenant = catalogEntryOf(ctx.registry, notificationType) !== undefined;
  const withToken = live.filter(
    (device) => canReceive(device) && (everyTenant || device.tenantId === ctx.tenantId),
  );
  const decrypted = await Promise.all(
    onePerDevice(withToken, ctx.tenantId).map(async (device) => ({
      id: device.id,
      tenantId: device.tenantId,
      platform: device.platform,
      token: await decryptStoredPii(String(device.token), "token", "channel-push:send"),
    })),
  );
  return decrypted.filter((device) => device.token !== PII_ERASED_SENTINEL);
}

type DeviceOutcome = "reached" | "permanent_failure" | "transient_failure";

// The device row lives in its own tenant, so the delete runs as that tenant's system user. The
// precondition is checked with the delete, so a token the device registered meanwhile survives.
export async function removeDeviceInItsTenant(
  db: Parameters<typeof pushDeviceExecutor.delete>[2],
  log: ChannelContext["log"],
  device: { readonly id: string; readonly tenantId: TenantId; readonly token: string },
): Promise<void> {
  try {
    const result = await pushDeviceExecutor.delete(
      { id: device.id },
      createSystemUser(device.tenantId),
      db,
      { expect: { tokenHash: pushTokenHashOf(device.token) } },
    );
    if (!result.isSuccess) throw new Error(result.error.message);
  } catch (err) {
    log?.warn(`push device removal failed: ${errorKindOf(err)}`, { deviceId: device.id });
  }
}

async function removeUnregisteredDevice(
  device: DeliverableDevice,
  ctx: ChannelContext,
): Promise<void> {
  const db =
    ctx.systemDb === undefined
      ? ctx.db
      : scopeTenantDbToTenant(
          ctx.systemDb.acknowledgeCrossTenant(CROSS_TENANT_REASON),
          device.tenantId,
        );
  await removeDeviceInItsTenant(db, ctx.log, device);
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
      ...pushContentForDevice(message, device, ctx),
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
// The list is read again before each try: a device that signed out meanwhile gets nothing, one that
// registered a new token is reached under it.
async function retryMissedDevices(
  missed: readonly DeliverableDevice[],
  delaysMs: readonly number[],
  reload: () => Promise<readonly DeliverableDevice[]>,
  send: (device: DeliverableDevice) => Promise<DeviceOutcome>,
  ctx: ChannelContext,
): Promise<void> {
  let openIds = new Set(missed.map((device) => device.id));
  for (const delayMs of delaysMs) {
    // skip: every device has the notification, refused it for good or signed out
    if (openIds.size === 0) return;
    await Bun.sleep(delayMs);
    let current: readonly DeliverableDevice[];
    try {
      current = (await reload()).filter((device) => openIds.has(device.id));
    } catch (err) {
      // Failing here would repeat the notification on the devices that already have it.
      ctx.log?.warn(`push device reload failed: ${errorKindOf(err)}`);
      return;
    }
    const outcomes = await Promise.all(current.map(send));
    openIds = new Set(
      current.filter((_, index) => outcomes[index] === "transient_failure").map(({ id }) => id),
    );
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
      return devices.some(canReceive) ? userId : null;
    },

    async send(address, message, ctx) {
      const reload = () => deliverableDevicesOf(address, message.notificationType, ctx);
      const devices = await reload();
      if (devices.length === 0) return { status: "skipped", error: "no_address" };
      const send = (device: DeliverableDevice) => sendToDevice(transport, device, message, ctx);
      const outcomes = await Promise.all(devices.map(send));
      if (outcomes.includes("reached")) {
        const missed = devices.filter((_, index) => outcomes[index] === "transient_failure");
        await retryMissedDevices(missed, retryDelaysMs, reload, send, ctx);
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
