export const CHANNEL_PUSH_FEATURE = "channel-push";

export const PUSH_DEVICE_PLATFORMS = ["ios", "android"] as const;
export type PushDevicePlatform = (typeof PUSH_DEVICE_PLATFORMS)[number];

export function isPushDevicePlatform(value: string): value is PushDevicePlatform {
  return PUSH_DEVICE_PLATFORMS.some((platform) => platform === value);
}

export const PUSH_DEVICE_TOKEN_MAX_LENGTH = 4096;
export const PUSH_DEVICE_NAME_MAX_LENGTH = 100;

// "denied": the user turned notifications off on the device, so no token exists. A row without a
// permission predates the field and counts as granted.
export const PUSH_DEVICE_PERMISSIONS = ["granted", "denied"] as const;
export type PushDevicePermission = (typeof PUSH_DEVICE_PERMISSIONS)[number];

// "too_late": the job ran long after the person pressed the button, so nothing was sent; an alarm
// that rings minutes later would only confuse.
export const PUSH_TEST_OUTCOMES = ["accepted", "rejected", "too_late"] as const;
export type PushTestOutcome = (typeof PUSH_TEST_OUTCOMES)[number];

export const PUSH_TEST_ANSWERS = ["rang", "silent", "nothing"] as const;
export type PushTestAnswer = (typeof PUSH_TEST_ANSWERS)[number];

export const PUSH_TEST_DELAY_SECONDS = 10;
export const PUSH_TEST_MAX_LATENESS_MS = 2 * 60 * 1000;
export const PUSH_TEST_RATE_LIMIT = { max: 5, windowSeconds: 600 } as const;

// Why a device is not part of a test alarm, in the words the device list and the test reply show.
export const PUSH_TEST_SKIP_REASONS = ["permission_off", "no_token", "browser"] as const;
export type PushTestSkipReason = (typeof PUSH_TEST_SKIP_REASONS)[number];

export const PushDeviceHandlers = {
  registerDevice: "channel-push:write:register-device",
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

export const PUSH_TEST_JOB = "channel-push:job:send-test-alarm";
export const PUSH_TEST_TITLE_KEY = "channel-push.test.title";
export const PUSH_TEST_BODY_KEY = "channel-push.test.body";

export const PUSH_DEVICE_KINDS = ["phone_or_tablet", "browser"] as const;
export type PushDeviceKind = (typeof PUSH_DEVICE_KINDS)[number];

export const PUSH_DEVICE_TOKEN_LOCK_NAMESPACE = 0x70_75_73_68; // 'push'

export const PUSH_DEVICE_SESSION_UNIQUE_CONSTRAINT = "read_push_devices_tenant_session_uniq";
