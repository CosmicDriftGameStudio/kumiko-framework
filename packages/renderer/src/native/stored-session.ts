import { isRecord } from "../headless/is-record.ts";
import type { FetchLike } from "../live/index.ts";
import {
  isDeviceSessionOver,
  isTokenExpired,
  renewDeviceSession,
  tokenClaimsOf,
} from "./device-session.ts";
import { appUserOf, type DeviceSession, type NativeSession } from "./native-session.ts";
import { scheduleWithTimeout } from "./schedule-with-timeout.ts";
import { createBearerFetch } from "./server-access.ts";
import type { NativeSecureStorage } from "./system-controls.ts";

// Keychain and keystore backends accept only these characters in a key.
function storageSafe(serverUrl: string): string {
  return serverUrl.replace(/[^A-Za-z0-9._-]/g, "_");
}

function tokenKeyOf(serverUrl: string): string {
  return `kumiko.session.${storageSafe(serverUrl)}`;
}

function deviceKeyOf(serverUrl: string): string {
  return `kumiko.device.${storageSafe(serverUrl)}`;
}

function userOfSessionAnswer(body: unknown): NativeSession["user"] | undefined {
  if (!isRecord(body) || body["isSuccess"] !== true) return undefined;
  return appUserOf(body["user"]);
}

function deviceSessionOf(value: unknown): DeviceSession | undefined {
  if (!isRecord(value)) return undefined;
  const { sessionId, deviceSecret, expiresAt } = value;
  const user = appUserOf(value["user"]);
  if (typeof sessionId !== "string" || sessionId === "") return undefined;
  if (typeof deviceSecret !== "string" || deviceSecret === "") return undefined;
  if (typeof expiresAt !== "string" || user === undefined) return undefined;
  return { sessionId, deviceSecret, user, expiresAt };
}

/** Runs one storage call at a time, in call order: a write still under way never lands after a later removal or write. */
export function storageInCallOrder(storage: NativeSecureStorage): NativeSecureStorage {
  let last: Promise<unknown> = Promise.resolve();
  function enqueue<T>(run: () => Promise<T>): Promise<T> {
    const result = last.then(run);
    last = result.catch(() => undefined);
    return result;
  }
  return {
    getItem: (key) => enqueue(() => storage.getItem(key)),
    setItem: (key, value) => enqueue(() => storage.setItem(key, value)),
    removeItem: (key) => enqueue(() => storage.removeItem(key)),
  };
}

/** Drops the writes of a session that is over, so they cannot replace the entries of the next one. */
export function storageWritingWhile(
  storage: NativeSecureStorage,
  isCurrent: () => boolean,
): NativeSecureStorage {
  return {
    ...storage,
    setItem: async (key, value) => {
      if (isCurrent()) await storage.setItem(key, value);
    },
  };
}

export async function saveStoredToken(
  storage: NativeSecureStorage,
  serverUrl: string,
  token: string,
): Promise<void> {
  try {
    await storage.setItem(tokenKeyOf(serverUrl), token);
  } catch {
    // Without the entry the next start asks for the sign-in again; the running session is unaffected.
  }
}

export async function saveStoredDeviceSession(
  storage: NativeSecureStorage,
  serverUrl: string,
  device: DeviceSession,
): Promise<boolean> {
  try {
    await storage.setItem(deviceKeyOf(serverUrl), JSON.stringify(device));
    return true;
  } catch {
    // Without the entry the session ends with its token, as without device sessions.
    return false;
  }
}

export async function readStoredDeviceSession(
  storage: NativeSecureStorage,
  serverUrl: string,
): Promise<DeviceSession | undefined> {
  let stored: string | undefined;
  try {
    stored = await storage.getItem(deviceKeyOf(serverUrl));
  } catch {
    return undefined;
  }
  if (stored === undefined || stored === "") return undefined;
  try {
    return deviceSessionOf(JSON.parse(stored));
  } catch {
    return undefined;
  }
}

/**
 * The renewed secret is written before the token: after a crash in between the device holds the
 * new secret and an old token, which the next renewal repairs; the server accepts the previous
 * secret until the new one was used, so the other order is not needed for safety.
 *
 * Returns the device session to go on with. A keychain refuses writes while the phone is locked; then
 * it is the one with the stored secret: the server keeps accepting it as the previous one, while two
 * unsaved rotations would leave a stored secret that counts as copied and ends the session.
 */
export async function saveRenewedSession(
  storage: NativeSecureStorage,
  serverUrl: string,
  renewed: { readonly token: string; readonly device: DeviceSession },
  previous: DeviceSession,
): Promise<DeviceSession> {
  if (!(await saveStoredDeviceSession(storage, serverUrl, renewed.device))) {
    return { ...renewed.device, deviceSecret: previous.deviceSecret };
  }
  await saveStoredToken(storage, serverUrl, renewed.token);
  return renewed.device;
}

async function removeEntry(storage: NativeSecureStorage, key: string): Promise<void> {
  try {
    await storage.removeItem(key);
  } catch {
    // A leftover entry is refused by the server on the next start and dropped then.
  }
}

export async function removeStoredDeviceSession(
  storage: NativeSecureStorage,
  serverUrl: string,
): Promise<void> {
  await removeEntry(storage, deviceKeyOf(serverUrl));
}

/** The stored device session, if it belongs to the stored token; one left from another sign-in is deleted. */
async function deviceSessionOfToken(
  storage: NativeSecureStorage,
  serverUrl: string,
  token: string,
): Promise<DeviceSession | undefined> {
  const device = await readStoredDeviceSession(storage, serverUrl);
  if (device === undefined || device.sessionId === tokenClaimsOf(token).sessionId) return device;
  await removeStoredDeviceSession(storage, serverUrl);
  return undefined;
}

/** Deletes the token and the device session of this server; other servers keep theirs. */
export async function clearStoredSession(
  storage: NativeSecureStorage,
  serverUrl: string,
): Promise<void> {
  // Both at once: a sign-in that follows must not get its entry removed by the second call.
  await Promise.all([
    removeEntry(storage, tokenKeyOf(serverUrl)),
    removeEntry(storage, deviceKeyOf(serverUrl)),
  ]);
}

export type RestoredSession =
  | {
      readonly kind: "restored";
      readonly session: NativeSession;
      readonly device?: DeviceSession;
      /** Opened from the stored user without the server: the user and roles still need a refresh. */
      readonly offline: boolean;
    }
  | { readonly kind: "expired" }
  | { readonly kind: "none" };

const NO_SESSION: RestoredSession = { kind: "none" };

function restoredOffline(token: string, device: DeviceSession): RestoredSession {
  return { kind: "restored", session: { token, user: device.user }, device, offline: true };
}

async function restoreByRenewal(
  storage: NativeSecureStorage,
  serverUrl: string,
  token: string,
  device: DeviceSession,
  send: FetchLike | undefined,
  nowMs: number,
): Promise<RestoredSession> {
  const renewed = await renewDeviceSession({
    serverUrl,
    device,
    nowMs,
    ...(send !== undefined && { send }),
  });
  if (renewed.kind === "refused") {
    await clearStoredSession(storage, serverUrl);
    return { kind: "expired" };
  }
  if (renewed.kind === "unreachable") return restoredOffline(token, device);
  const kept = await saveRenewedSession(storage, serverUrl, renewed, device);
  return {
    kind: "restored",
    session: { token: renewed.token, user: renewed.device.user },
    device: kept,
    offline: false,
  };
}

type ServerAnswer =
  | { readonly kind: "user"; readonly user: NativeSession["user"] }
  | { readonly kind: "refused" }
  | { readonly kind: "unavailable" };

export async function askServerForUser(
  serverUrl: string,
  token: string,
  send: FetchLike | undefined,
): Promise<ServerAnswer> {
  let response: Response;
  try {
    response = await createBearerFetch(() => token, send)(`${serverUrl}/api/auth/session`, {
      headers: { Accept: "application/json" },
    });
  } catch {
    return { kind: "unavailable" };
  }
  if (response.status === 401) return { kind: "refused" };
  if (!response.ok) return { kind: "unavailable" };
  const user = userOfSessionAnswer(await response.json().catch(() => null));
  return user === undefined ? { kind: "unavailable" } : { kind: "user", user };
}

/** How long the start waits for the server before the stored user opens the app. */
const START_ANSWER_MS = 5_000;

// Only the question who is signed in may be left behind; a renewal rotates the device secret and must finish.
function answerInTime(
  asked: Promise<ServerAnswer>,
  wait: (run: () => void, ms: number) => () => void,
): Promise<ServerAnswer> {
  return new Promise((resolve) => {
    const cancel = wait(() => resolve({ kind: "unavailable" }), START_ANSWER_MS);
    void asked.then((answer) => {
      cancel();
      resolve(answer);
    });
  });
}

/**
 * The session for the stored token, with the user as the server sees it now. A refusal deletes the
 * entries and reports "expired". With a stored device session an expired token is renewed first,
 * and no network, a server error or a server that stays silent opens the app from the stored user;
 * without one these keep the token (the next start tries again) and report "none".
 */
export async function restoreStoredSession(
  storage: NativeSecureStorage,
  serverUrl: string,
  send?: FetchLike,
  nowMs: () => number = Date.now,
  wait: (run: () => void, ms: number) => () => void = scheduleWithTimeout,
): Promise<RestoredSession> {
  let token: string | undefined;
  try {
    token = await storage.getItem(tokenKeyOf(serverUrl));
  } catch {
    return NO_SESSION;
  }
  if (token === undefined || token === "") return NO_SESSION;
  const device = await deviceSessionOfToken(storage, serverUrl, token);
  if (device !== undefined && isDeviceSessionOver(device, nowMs())) {
    await clearStoredSession(storage, serverUrl);
    return { kind: "expired" };
  }
  if (device !== undefined && isTokenExpired(token, nowMs())) {
    return restoreByRenewal(storage, serverUrl, token, device, send, nowMs());
  }
  const asked = askServerForUser(serverUrl, token, send);
  // Without a device session there is no stored user to open from, so this start keeps waiting.
  const answer = await (device === undefined ? asked : answerInTime(asked, wait));
  if (answer.kind === "refused") {
    if (device !== undefined) {
      return restoreByRenewal(storage, serverUrl, token, device, send, nowMs());
    }
    await clearStoredSession(storage, serverUrl);
    return { kind: "expired" };
  }
  if (answer.kind === "unavailable") {
    return device === undefined ? NO_SESSION : restoredOffline(token, device);
  }
  const session = { token, user: answer.user };
  if (device === undefined) return { kind: "restored", session, offline: false };
  const refreshed = { ...device, user: answer.user };
  await saveStoredDeviceSession(storage, serverUrl, refreshed);
  return { kind: "restored", session, device: refreshed, offline: false };
}
