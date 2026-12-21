import { DELIVERY_CHANNEL_EXTENSION } from "@cosmicdrift/kumiko-bundled-features/delivery";
import {
  bootRuleError,
  defineFeature,
  EXT_USER_DATA,
  type FeatureDefinition,
  QnTypes,
  qn,
} from "@cosmicdrift/kumiko-framework/engine";
import { SESSION_REVOKED_EVENT_QN } from "../sessions/index.ts";
import { CHANNEL_PUSH_BOOT_RULES } from "./boot-rules.ts";
import { PUSH_CHANNEL_NAME, PUSH_TEST_BODY_KEY, PUSH_TEST_TITLE_KEY } from "./constants.ts";
import { removeDeadSessionDevicesJob } from "./dead-session-cleanup.job.ts";
import { pushDeviceEntity } from "./entity.ts";
import { answerTestWrite } from "./handlers/answer-test.write.ts";
import { myDevicesQuery } from "./handlers/my-devices.query.ts";
import { recordTestResultWrite } from "./handlers/record-test-result.write.ts";
import { registerDeviceWrite } from "./handlers/register-device.write.ts";
import { releaseDeviceTokenWrite } from "./handlers/release-device-token.write.ts";
import { removeSessionDevicesWrite } from "./handlers/remove-session-devices.write.ts";
import { sendTestWrite } from "./handlers/send-test.write.ts";
import { signOutDeviceWrite } from "./handlers/sign-out-device.write.ts";
import { signOutOtherDevicesWrite } from "./handlers/sign-out-other-devices.write.ts";
import { createPushChannel, type PushChannelOptions } from "./push-channel.ts";
import { removeRevokedSessionDevicesJob } from "./revoke-cleanup.job.ts";
import { myDevicesScreen } from "./screens.ts";
import { createTestAlarmJob } from "./test-alarm.job.ts";
import { pushDeviceDeleteHook, pushDeviceExportHook } from "./user-data-hooks.ts";
import { MY_DEVICES_I18N } from "./web/devices-i18n.ts";

export function createChannelPushFeature(options: PushChannelOptions): FeatureDefinition {
  const channel = createPushChannel(options);
  const storesDevices = options.resolveToken === undefined;
  const testAlarmJob = createTestAlarmJob({
    transport: options.transport,
    testSound: options.testSound === true,
  });

  return defineFeature("channel-push", (r) => {
    // The revoke cleanup finds the devices of a revoked session across tenants.
    if (storesDevices) r.systemScope();
    r.describe(
      "Delivers push notifications through a `PushTransport` (`createExpoPushTransport()` ships for the Expo push service, `createApnsPushTransport()` and `createFcmPushTransport()` send straight to Apple and Google, `createPlatformPushTransport({ ios, android })` picks one per device platform, or bring your own adapter, or use `createInMemoryPushTransport()` for tests) registered as the `push` channel in the delivery system. Without `resolveToken` the channel keeps one push device per session in the event-sourced `push-device` entity (`read_push_devices`, token encrypted under the user's key, part of the user's export and erasure): the signed-in app registers its OS token through `channel-push:write:register-device` (`{ platform: \"ios\" | \"android\", token, permission?: \"granted\", deviceName? }`, or `{ platform, permission: \"denied\", deviceName? }` when notifications are off on the device (a token sent along with denied is only used to remove the previous owner of the device, it is not stored); user and session taken from the caller, refused without a session; devices without a token are skipped when sending), a repeat from the same session replaces the token, registering a token another session already holds (a device handed to a different user) removes the older entry in every tenant (the same person's second administration keeps its own), and a notification fans out to every device of the user, in every tenant they are a member of, whose session is still live, each physical device once (the delivery layer sets `systemDb` on the channel context for that; without it only the message tenant's devices are reached; a device signed in to another tenant gets the message's `tenantId` next to `data.target`), neither revoked nor expired (`sent` when at least one transport call went through; a device that missed it for a passing reason is tried again on its own (`retryDelaysMs`), the others are not sent it twice; when none went through and at least one failure was not permanent the send throws `send_failed` and the delivery job tries again; `send_failed` without a retry when every failure was permanent; `no_address` when the user has no device). A device the transport rejects with `DeviceNotRegistered` while sending is removed, unless it registered a new token meanwhile; Expo receipts arrive later and still need `onDeviceNotRegistered` on `createExpoPushTransport`. A device that missed a notification other devices got is tried again after `retryDelaysMs` (default 2 and 10 seconds) with the device list read anew, so a signed-out device gets nothing. `tenantHasPushDevices(db)` tells whether the tenant of that db handle has any device, so an app can skip delivery when nobody uses the app; `pushDeviceUserIds(db, tenantId)` returns the members who have one. `createExpoPushTransport({ accessToken })` sends the Expo access token that projects with enhanced push security require. `presentation` on every shipped transport maps each message to how it is shown: `sound`, `priority`, `channelId` and `interruptionLevel` (`PushMessage.notificationType` tells what the message is); without it Expo plays no sound and its request body is unchanged. A notification with a catalog entry is sent differently: only its title, text, type and `data.target` (when it is a valid in-app target) reach Apple, Google or Expo, plus the fields `templates.push` returns under `pushData` (for example what the installed app reads on tap, or a marker the own transport evaluates; `target` and `tenantId` there are ignored, and the inbox does not keep them), never the rest of `data`; the entry's `sound: true` (alarms only) rings with time-sensitive priority, a message without it is silent, and the entry's time to live becomes the expiry (`apns-expiration`, `android.ttl`, Expo `ttl`) so an outdated alarm is not delivered hours later. Such a notification that allows the push channel must declare `templates.push` (boot-checked), because the general title could carry names or amounts onto the lock screen. `createPlatformPushTransport({ ios, android })` picks a transport by the platform of the stored device, so it works in the device mode only: with `resolveToken` the message has no platform and is refused. When `sessions` announces a revoked session (logout, sign out everywhere) a job removes its devices, and a daily maintenance job removes the devices of expired or deleted sessions. `channel-push:query:my-devices` lists the person's own live devices in every administration with notification state and last test; `channel-push:write:send-test` sends a fixed test text to every own device with notifications on after 10 seconds (scheduled as a deferred job, at most 5 per 10 minutes, rings only with `testSound: true`) and answers which devices it goes to and which not and why; `channel-push:write:answer-test` records whether it rang on the calling device. Requires `delivery` and, in this mode, `sessions`, `tenant` and `jobs`. With `resolveToken` (userId to one token you store yourself) nothing is stored and the channel behaves as a plain token sender.",
    );
    r.uiHints({
      displayLabel: "Push Channel",
      category: "notifications",
      recommended: false,
    });
    // jobs: without it no job runner starts, so the revoke and expiry cleanups never run.
    // tenant: delivery reaches a person's devices only in tenants they are an active member of.
    if (storesDevices) r.requires({ features: ["delivery", "sessions", "tenant", "jobs"] });
    else r.requires({ features: ["delivery"] });

    r.bootCheck(({ features }) => {
      for (const feature of features) {
        for (const [name, notification] of Object.entries(feature.notifications ?? {})) {
          const { catalog, templates } = notification;
          if (catalog === undefined || !Object.hasOwn(catalog.channels, PUSH_CHANNEL_NAME)) {
            continue;
          }
          if (templates?.[PUSH_CHANNEL_NAME] !== undefined) continue;
          const type = qn(feature.name, QnTypes.notify, name);
          throw bootRuleError(CHANNEL_PUSH_BOOT_RULES.catalogPushNeedsTemplate, {
            message: `[channel-push] notification "${type}" allows the push channel in its catalog entry but has no templates.push; without it the general title, which may carry names or amounts, would show on the lock screen. Add templates.push with a short text without personal data, or remove push from the channels.`,
          });
        }
      }
    });

    r.screen(myDevicesScreen);
    r.translations({ keys: MY_DEVICES_I18N });
    r.translations({
      keys: {
        [PUSH_TEST_TITLE_KEY]: { en: "Test alarm" },
        [PUSH_TEST_BODY_KEY]: {
          en: "This is a test. If you see or hear this, notifications reach this device.",
        },
        "channel-push:write:register-device:field:permission": {
          en: "Notifications on the device",
        },
        "channel-push:write:register-device:field:deviceName": { en: "Device name" },
        "channel-push:write:send-test:title": { en: "Send test alarm in 10 seconds" },
        "channel-push:write:sign-out-device:title": { en: "Sign out a device" },
        "channel-push:write:answer-test:title": { en: "Answer the test alarm" },
        "channel-push:write:answer-test:field:result": { en: "Did it ring?" },
        "channel-push:write:record-test-result:title": { en: "Store the result of a test alarm" },
        "channel-push:write:record-test-result:field:deviceId": { en: "Device" },
        "channel-push:write:record-test-result:field:outcome": { en: "Result" },
        "channel-push:write:record-test-result:field:atMs": { en: "Sent at" },
        "channel-push:query:my-devices:title": { en: "My devices" },
        "delivery.channel.push": { en: "Push" },
        "channel-push:write:register-device:title": { en: "Register device for notifications" },
        "channel-push:write:register-device:field:platform": { en: "Platform" },
        "channel-push:write:register-device:field:token": { en: "Device token" },
        "channel-push:write:release-device-token:title": { en: "Release device token" },
        "channel-push:write:release-device-token:field:token": { en: "Device token" },
        "channel-push:write:remove-session-devices:title": {
          en: "Remove devices of signed-out sessions",
        },
        "channel-push:write:remove-session-devices:field:sessionIds": { en: "Sessions" },
        "channel-push:write:sign-out-device:field:sessionId": { en: "Device" },
        "channel-push:write:sign-out-other-devices:title": { en: "Sign out all other devices" },
        "screen:my-devices.title": { en: "Signed-in devices" },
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
    r.writeHandler(releaseDeviceTokenWrite);
    r.writeHandler(removeSessionDevicesWrite);
    r.writeHandler(sendTestWrite);
    r.writeHandler(signOutDeviceWrite);
    r.writeHandler(signOutOtherDevicesWrite);
    r.writeHandler(answerTestWrite);
    r.writeHandler(recordTestResultWrite);
    r.queryHandler(myDevicesQuery);
    r.job({
      name: "send-test-alarm",
      trigger: { manual: true },
      // A device the provider reports as unregistered is removed; the app registers it again on its next start.
      irreversibleWithoutEntryHandler: "rebuildable-derived-data",
      handler: (payload, ctx) => testAlarmJob(payload, ctx),
    });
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
