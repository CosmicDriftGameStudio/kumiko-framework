export const MY_DEVICES_SCREEN_ID = "my-devices";

export const PushDeviceHandlers = {
  registerDevice: "channel-push:write:register-device",
  releaseDeviceToken: "channel-push:write:release-device-token",
  removeSessionDevices: "channel-push:write:remove-session-devices",
  sendTest: "channel-push:write:send-test",
  answerTest: "channel-push:write:answer-test",
  recordTestResult: "channel-push:write:record-test-result",
  signOutDevice: "channel-push:write:sign-out-device",
  signOutOtherDevices: "channel-push:write:sign-out-other-devices",
} as const;

export const PushDeviceQueries = {
  myDevices: "channel-push:query:my-devices",
} as const;
