// What only the app's masks need: handler and screen ids, the send-test answer and the device
// picks. The answer types and rules shared with the web live in @cosmicdrift/kumiko-types/notification-settings.
import type {
  CellEntry,
  DeliveryMode,
  DeviceRow,
  TestAnswer,
} from "@cosmicdrift/kumiko-types/notification-settings";

export const DELIVERY_HANDLER_SET_PREFERENCE = "delivery:write:set-preference";
export const DELIVERY_QUERY_NOTIFICATION_SETTINGS = "delivery:query:notification-settings";
export const PUSH_QUERY_MY_DEVICES = "channel-push:query:my-devices";
export const PUSH_HANDLER_SEND_TEST = "channel-push:write:send-test";
export const PUSH_HANDLER_ANSWER_TEST = "channel-push:write:answer-test";
export const PUSH_HANDLER_SIGN_OUT_DEVICE = "channel-push:write:sign-out-device";

export const NOTIFICATION_SETTINGS_SCREEN_ID = "notification-settings";
export const MY_DEVICES_SCREEN_ID = "my-devices";
/** Search parameter that opens the settings screen straight on the test alarm ("1") or on the help for an answer given elsewhere. */
export const START_TEST_PARAM = "test";

/** The answers to "did it ring?", in the order they are offered. */
export const ANSWERS: readonly TestAnswer[] = ["rang", "silent", "nothing"];

export const CHANNEL_EMAIL = "email";
export const CHANNEL_PUSH = "push";

export type SendTestDevice = {
  readonly sessionId: string;
  readonly name: string | null;
  readonly kind: "phone_or_tablet" | "browser";
  readonly current: boolean;
};

export type SkipReason = "permission_off" | "no_token" | "browser";

export type SendTestResult = {
  readonly sendsAt: string;
  readonly delaySeconds: number;
  readonly goesTo: readonly SendTestDevice[];
  readonly notSent: readonly (SendTestDevice & { readonly reason: SkipReason })[];
};

export function phones(rows: readonly DeviceRow[]): readonly DeviceRow[] {
  return rows.filter((row) => row.kind === "phone_or_tablet");
}

export function phonesWithoutAlarms(rows: readonly DeviceRow[]): readonly DeviceRow[] {
  return phones(rows).filter((row) => row.notifications === "off_on_device");
}

/** The test the person ran most recently on any device, with the device it belongs to. */
export function latestTestOf(rows: readonly DeviceRow[]): DeviceRow | undefined {
  let latest: DeviceRow | undefined;
  for (const row of rows) {
    const at = row.lastTest?.at ?? null;
    if (at === null) continue;
    if (latest === undefined || at > (latest.lastTest?.at ?? "")) latest = row;
  }
  return latest;
}

export function currentDeviceOf(rows: readonly DeviceRow[]): DeviceRow | undefined {
  return rows.find((row) => row.current);
}

/** The device row that has to answer a test at the next open: its own session, an open question. */
export function openQuestionOf(rows: readonly DeviceRow[]): DeviceRow | undefined {
  return rows.find((row) => row.current && row.lastTest?.answerOpen === true);
}

export function withOptimistic(
  entries: readonly CellEntry[],
  mode: DeliveryMode | undefined,
): readonly CellEntry[] {
  if (mode === undefined) return entries;
  return entries.map((entry) => ({ ...entry, state: { ...entry.state, effective: mode } }));
}

export function isRateLimited(error: {
  readonly httpStatus: number;
  readonly code: string;
}): boolean {
  return error.httpStatus === 429 || error.code === "rate_limited";
}
