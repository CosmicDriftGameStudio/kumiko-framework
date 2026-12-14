export const CHANNEL_PUSH_FEATURE = "channel-push";

export const PUSH_DEVICE_PLATFORMS = ["ios", "android"] as const;
export type PushDevicePlatform = (typeof PUSH_DEVICE_PLATFORMS)[number];

export function isPushDevicePlatform(value: string): value is PushDevicePlatform {
  return PUSH_DEVICE_PLATFORMS.some((platform) => platform === value);
}

export const PUSH_DEVICE_TOKEN_MAX_LENGTH = 4096;

export const PushDeviceHandlers = {
  registerDevice: "channel-push:write:register-device",
  removeSessionDevices: "channel-push:write:remove-session-devices",
} as const;

export const PUSH_DEVICE_TOKEN_LOCK_NAMESPACE = 0x70_75_73_68; // 'push'

export const PUSH_DEVICE_SESSION_UNIQUE_CONSTRAINT = "read_push_devices_tenant_session_uniq";
