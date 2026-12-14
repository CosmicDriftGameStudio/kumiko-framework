---
"@cosmicdrift/kumiko-bundled-features": minor
---

Push alerts can be audible and survive a failing push service.

`createExpoPushTransport`, `createApnsPushTransport` and `createFcmPushTransport` take `presentation`, a function from the message to `sound`, `priority`, `channelId` and `interruptionLevel`, so an alert can play a sound and break through quiet hours; `PushMessage` carries the `notificationType` for it. Without the option the Expo request body is unchanged. When no device received a notification and at least one failure was not permanent, the device channel now throws `send_failed` so the delivery job tries again; when some devices got it and others failed for a passing reason, only those others are tried again (`retryDelaysMs`, by default after 2 and 10 seconds). A device the transport rejects with `DeviceNotRegistered` is removed. `tenantHasPushDevices(db, tenantId)` tells whether a tenant has any push device.

`createApnsPushTransport` (HTTP/2, ES256 provider token) and `createFcmPushTransport` (HTTP v1, service-account JWT) send without Expo; `createPlatformPushTransport({ ios, android })` routes by the device platform, which `PushMessage.platform` now carries. A token rejected as `BadDeviceToken`, `DeviceTokenNotForTopic` or `INVALID_ARGUMENT` is a permanent failure but the device is kept, so a wrong environment or project never deletes devices. Logs and errors carry fixed codes only, never tokens or provider text.

`createApnsPushTransport` (HTTP/2, ES256 provider token) and `createFcmPushTransport` (HTTP v1, service-account JWT) send without Expo; `createPlatformPushTransport({ ios, android })` routes by the device platform, which `PushMessage.platform` now carries. A token rejected as `BadDeviceToken`, `DeviceTokenNotForTopic` or `INVALID_ARGUMENT` is a permanent failure but the device is kept, so a wrong environment or project never deletes devices. Logs and errors carry fixed codes only, never tokens or provider text.

<!-- kumiko-changes
feature: channel-push
type: improvement
title: Audible push alerts, direct APNs and FCM transports, retry on transient failure
detail: `createExpoPushTransport` takes `presentation` (sound, priority, channelId, interruptionLevel per message), `createApnsPushTransport`, `createFcmPushTransport` and `createPlatformPushTransport` send without Expo, `PushMessage` carries `notificationType` and `platform`, and the device channel retries a notification no device received when a failure was not permanent, and retries single devices that missed it without sending it twice to the others. Devices Expo reports as `DeviceNotRegistered` are removed; `tenantHasPushDevices` tells whether a tenant has any device.
-->
