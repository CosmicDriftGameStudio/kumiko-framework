---
"@cosmicdrift/kumiko-bundled-features": minor
---

channel-push ships an Expo push transport, so native apps no longer write their own.

<!-- kumiko-changes
feature: channel-push
type: feature
title: createExpoPushTransport sends through the Expo push service
detail: createExpoPushTransport() is a ready PushTransport for Expo push tokens. It checks delivery receipts after 60 seconds with retries, reports DeviceNotRegistered tokens through onDeviceNotRegistered(tokenHash) and throws only error codes, never Expo's free text. pushTokenHashOf(token) is the one tokenHash definition used by register-device and the transport.
-->
