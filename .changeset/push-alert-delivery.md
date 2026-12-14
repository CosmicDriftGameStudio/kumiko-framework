---
"@cosmicdrift/kumiko-bundled-features": patch
---

Push alerts can be audible, survive a failing push service and go straight to Apple and Google.

`createExpoPushTransport`, `createApnsPushTransport` and `createFcmPushTransport` take `presentation`, a function from the message to how it is shown (`sound`, `priority`, `channelId`, `interruptionLevel`), so an alert can play a sound and break through quiet hours; `PushMessage` carries the `notificationType` for it. Without the option the Expo request body is unchanged.

When no device received a notification and at least one failure was not permanent, the device channel now throws `send_failed` so the delivery job tries again. When some devices got it and others failed for a passing reason, only those others are tried again (`retryDelaysMs`, by default after 2 and 10 seconds), with the device list read anew, so a device that signed out meanwhile gets nothing. A device the transport rejects with `DeviceNotRegistered` while sending is removed unless it registered a new token meanwhile; Expo receipts arrive later and still need `onDeviceNotRegistered`. `tenantHasPushDevices(db, tenantId)` tells whether a tenant has any push device.

`createApnsPushTransport` (HTTP/2, ES256 provider token) and `createFcmPushTransport` (HTTP v1, service-account JWT) send without Expo; `createPlatformPushTransport({ ios, android })` routes by the device platform, which `PushMessage.platform` carries. The platform is only known in the device mode, so it does not work together with `resolveToken`. A token rejected as `BadDeviceToken`, `DeviceTokenNotForTopic` or `INVALID_ARGUMENT` is a permanent failure but the device is kept, so a wrong environment or project never deletes devices. Logs and errors carry fixed codes only, never tokens or provider text.

<!-- kumiko-changes
feature: channel-push
type: improvement
title: Audible push alerts, direct APNs and FCM transports, retry on transient failure
detail: `createExpoPushTransport`, `createApnsPushTransport` and `createFcmPushTransport` take `presentation` (sound, priority, channelId, interruptionLevel per message), `createPlatformPushTransport` routes by device platform, `PushMessage` carries `notificationType` and `platform`, and the device channel retries a notification no device received when a failure was not permanent, and retries single devices that missed it without sending it twice to the others. Devices rejected with `DeviceNotRegistered` while sending are removed; `tenantHasPushDevices` tells whether a tenant has any device.
-->
