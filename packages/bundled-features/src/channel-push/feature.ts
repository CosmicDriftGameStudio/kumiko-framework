import { DELIVERY_CHANNEL_EXTENSION } from "@cosmicdrift/kumiko-bundled-features/delivery";
import {
  defineFeature,
  EXT_USER_DATA,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { SESSION_REVOKED_EVENT_QN } from "../sessions/index.ts";
import { removeDeadSessionDevicesJob } from "./dead-session-cleanup.job.ts";
import { pushDeviceEntity } from "./entity.ts";
import { registerDeviceWrite } from "./handlers/register-device.write.ts";
import { removeSessionDevicesWrite } from "./handlers/remove-session-devices.write.ts";
import { createPushChannel, type PushChannelOptions } from "./push-channel.ts";
import { removeRevokedSessionDevicesJob } from "./revoke-cleanup.job.ts";
import { pushDeviceDeleteHook, pushDeviceExportHook } from "./user-data-hooks.ts";

export function createChannelPushFeature(options: PushChannelOptions): FeatureDefinition {
  const channel = createPushChannel(options);
  const storesDevices = options.resolveToken === undefined;

  return defineFeature("channel-push", (r) => {
    // The revoke cleanup finds the devices of a revoked session across tenants.
    if (storesDevices) r.systemScope();
    r.describe(
      'Delivers push notifications through a `PushTransport` (`createExpoPushTransport()` ships for the Expo push service, `createApnsPushTransport()` and `createFcmPushTransport()` send straight to Apple and Google, `createPlatformPushTransport({ ios, android })` picks one per device platform, or bring your own adapter, or use `createInMemoryPushTransport()` for tests) registered as the `push` channel in the delivery system. Without `resolveToken` the channel keeps one push device per session in the event-sourced `push-device` entity (`read_push_devices`, token encrypted under the user\'s key, part of the user\'s export and erasure): the signed-in app registers its OS token through `channel-push:write:register-device` (`{ platform: "ios" | "android", token }`, user and session taken from the caller, refused without a session), a repeat from the same session replaces the token, registering a token another session already holds (a device handed to a different user) removes the older entry, and a notification fans out to every device of the user in the tenant whose session is still live, neither revoked nor expired (`sent` when at least one transport call went through; a device that missed it for a passing reason is tried again on its own (`retryDelaysMs`), the others are not sent it twice; when none went through and at least one failure was not permanent the send throws `send_failed` and the delivery job tries again; `send_failed` without a retry when every failure was permanent; `no_address` when the user has no device). A device the transport rejects with `DeviceNotRegistered` while sending is removed, unless it registered a new token meanwhile; Expo receipts arrive later and still need `onDeviceNotRegistered` on `createExpoPushTransport`. A device that missed a notification other devices got is tried again after `retryDelaysMs` (default 2 and 10 seconds) with the device list read anew, so a signed-out device gets nothing. `tenantHasPushDevices(db)` tells whether the tenant of that db handle has any device, so an app can skip delivery when nobody uses the app; `pushDeviceUserIds(db, tenantId)` returns the members who have one. `createExpoPushTransport({ accessToken })` sends the Expo access token that projects with enhanced push security require. `presentation` on every shipped transport maps each message to how it is shown: `sound`, `priority`, `channelId` and `interruptionLevel` (`PushMessage.notificationType` tells what the message is); without it Expo plays no sound and its request body is unchanged. `createPlatformPushTransport({ ios, android })` picks a transport by the platform of the stored device, so it works in the device mode only: with `resolveToken` the message has no platform and is refused. When `sessions` announces a revoked session (logout, sign out everywhere) a job removes its devices, and a daily maintenance job removes the devices of expired or deleted sessions. Requires `delivery` and, in this mode, `sessions` and `jobs`. With `resolveToken` (userId to one token you store yourself) nothing is stored and the channel behaves as a plain token sender.',
    );
    r.uiHints({
      displayLabel: "Push Channel",
      category: "notifications",
      recommended: false,
    });
    // jobs: without it no job runner starts, so the revoke and expiry cleanups never run.
    if (storesDevices) r.requires({ features: ["delivery", "sessions", "jobs"] });
    else r.requires({ features: ["delivery"] });

    r.translations({
      keys: {
        "delivery.channel.push": { en: "Push" },
        "channel-push:write:register-device:title": { en: "Register device for notifications" },
        "channel-push:write:register-device:field:platform": { en: "Platform" },
        "channel-push:write:register-device:field:token": { en: "Device token" },
        "channel-push:write:remove-session-devices:title": {
          en: "Remove devices of signed-out sessions",
        },
        "channel-push:write:remove-session-devices:field:sessionIds": { en: "Sessions" },
      },
    });
    r.applyExtension({
      name: DELIVERY_CHANNEL_EXTENSION,
      entity: "push",
      mode: channel.mode,
      resolve: channel.resolve,
      send: channel.send,
    });

    if (!storesDevices) return;

    r.entity(pushDeviceEntity);
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "push-device",
      export: pushDeviceExportHook,
      delete: pushDeviceDeleteHook,
    });
    r.writeHandler(registerDeviceWrite);
    r.writeHandler(removeSessionDevicesWrite);
    r.job({
      name: "remove-revoked-session-devices",
      trigger: { on: SESSION_REVOKED_EVENT_QN },
      runIn: "worker",
      concurrency: "sequential",
      retries: 3,
      backoff: "exponential",
      handler: (payload, ctx) => removeRevokedSessionDevicesJob(payload, ctx),
    });
    r.job({
      name: "remove-dead-session-devices",
      trigger: { maintenance: true },
      concurrency: "skip",
      handler: (payload, ctx) => removeDeadSessionDevicesJob(payload, ctx),
    });
  });
}
