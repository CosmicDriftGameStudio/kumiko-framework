import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { PushNotificationState } from "@cosmicdrift/kumiko-types/notification-settings";
import { isNativeAppSession, ownLiveSessions } from "../sessions/index.ts";
import { decryptStoredPii } from "../shared/index.ts";
import {
  PUSH_TEST_ANSWERS,
  type PushDeviceKind,
  type PushDevicePlatform,
  type PushTestAnswer,
  type PushTestOutcome,
  type PushTestSkipReason,
} from "./constants.ts";
import { pushDeviceTable } from "./executor.ts";

type StoredDevice = {
  readonly id: string;
  readonly sessionId: string;
  readonly platform: PushDevicePlatform | null;
  readonly token: string | null;
  readonly tokenHash: string | null;
  readonly permission: string | null;
  readonly deviceName: string | null;
  readonly lastTestAt: unknown;
  readonly lastTestOutcome: PushTestOutcome | null;
  readonly lastTestAnswer: string | null;
};

export type OwnDevice = {
  readonly sessionId: string;
  // Every live session of the same physical phone, the shown one included.
  readonly sessionIds: readonly string[];
  readonly name: string | null;
  readonly kind: PushDeviceKind;
  // From the stored device; null for a browser and for a device that has not reported yet.
  readonly platform: PushDevicePlatform | null;
  readonly signedInAt: unknown;
  readonly lastActiveAt: unknown;
  readonly notifications: PushNotificationState;
  readonly deviceId: string | null;
  // Names the physical device across administrations; never shown.
  readonly tokenHash: string | null;
  readonly lastTest: {
    readonly at: unknown;
    readonly outcome: PushTestOutcome | null;
    readonly answer: PushTestAnswer | null;
    // Sent and not answered yet: the list asks "did it ring?".
    readonly answerOpen: boolean;
  } | null;
};

function notificationStateOf(
  kind: PushDeviceKind,
  device: StoredDevice | undefined,
): PushNotificationState {
  if (kind === "browser") return "not_available";
  if (device === undefined) return "unknown";
  if (device.permission === "denied") return "off_on_device";
  return device.token === null || device.token === "" ? "unknown" : "on";
}

function lastTestOf(device: StoredDevice | undefined): OwnDevice["lastTest"] {
  if (device === undefined || device.lastTestAt == null) return null;
  const answer = PUSH_TEST_ANSWERS.find((known) => known === device.lastTestAnswer) ?? null;
  return {
    at: device.lastTestAt,
    outcome: device.lastTestOutcome,
    answer,
    answerOpen: answer === null && device.lastTestOutcome === "accepted",
  };
}

// The person's own live sessions in every administration with what the push registry knows about
// each. Both reads hang on the caller's userId only, so pass a db that reads across tenants; a
// foreign person's devices cannot be named.
export async function ownDevicesOf(
  db: TenantDb,
  userId: string,
  decryptContext: string,
): Promise<readonly OwnDevice[]> {
  const sessions = await ownLiveSessions(db, userId, decryptContext);
  const stored = await selectMany<StoredDevice>(db, pushDeviceTable, { userId });
  const bySession = new Map(stored.map((device) => [device.sessionId, device]));
  return Promise.all(
    sessions.map(async (session) => {
      const device = bySession.get(session.id);
      const kind: PushDeviceKind =
        device !== undefined || isNativeAppSession(session) ? "phone_or_tablet" : "browser";
      const givenName =
        device?.deviceName != null && device.deviceName !== ""
          ? await decryptStoredPii(device.deviceName, "deviceName", decryptContext)
          : null;
      return {
        sessionId: session.id,
        sessionIds: [session.id],
        name: givenName ?? session.deviceLabel,
        kind,
        platform: kind === "browser" ? null : (device?.platform ?? null),
        signedInAt: session.signedInAt ?? session.createdAt,
        lastActiveAt: session.lastSeenAt,
        notifications: notificationStateOf(kind, device),
        deviceId: device?.id ?? null,
        tokenHash: device?.tokenHash ?? null,
        lastTest: lastTestOf(device),
      };
    }),
  );
}

// Why a device cannot ring in a test alarm; undefined when it can.
export function testSkipReasonOf(device: OwnDevice): PushTestSkipReason | undefined {
  switch (device.notifications) {
    case "on":
      return undefined;
    case "off_on_device":
      return "permission_off";
    case "unknown":
      return "no_token";
    case "not_available":
      return "browser";
  }
}

function instantMs(value: unknown): number {
  return value == null
    ? Number.NEGATIVE_INFINITY
    : Temporal.Instant.from(String(value)).epochMilliseconds;
}

function latestBy(devices: readonly OwnDevice[], pick: (device: OwnDevice) => unknown): OwnDevice {
  return devices.reduce((best, device) =>
    instantMs(pick(device)) > instantMs(pick(best)) ? device : best,
  );
}

function mergeOnePhone(
  group: readonly OwnDevice[],
  currentSessionId: string | undefined,
): OwnDevice {
  const shown =
    group.find((device) => device.sessionId === currentSessionId) ??
    latestBy(group, (device) => device.lastActiveAt);
  const withTest = group.filter((device) => device.lastTest !== null);
  const earliest = group.reduce((best, device) =>
    instantMs(device.signedInAt) < instantMs(best.signedInAt) ? device : best,
  );
  return {
    ...shown,
    signedInAt: earliest.signedInAt,
    lastActiveAt: latestBy(group, (device) => device.lastActiveAt).lastActiveAt,
    lastTest:
      withTest.length === 0 ? null : latestBy(withTest, (device) => device.lastTest?.at).lastTest,
    sessionIds: group.flatMap((device) => device.sessionIds),
  };
}

// The same phone signed in to several administrations is one device: one row in the list, one
// sound in a test alarm. The row shows the calling session when it belongs to the phone, else the
// most recently active one. Devices without a token hash (notifications off on the device, browsers)
// cannot be told apart and stay one row per session.
export function mergePhysicalDevices(
  devices: readonly OwnDevice[],
  currentSessionId: string | undefined,
): readonly OwnDevice[] {
  const groups = new Map<string, OwnDevice[]>();
  for (const device of devices) {
    const key = device.tokenHash ?? `session:${device.sessionId}`;
    groups.set(key, [...(groups.get(key) ?? []), device]);
  }
  return [...groups.values()].map((group) => mergeOnePhone(group, currentSessionId));
}

// The same phone signed in to two administrations is one device for a test alarm: one sound, not two.
export const onePerPhysicalDevice = (devices: readonly OwnDevice[]): readonly OwnDevice[] =>
  mergePhysicalDevices(devices, undefined);
