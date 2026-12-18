import { isRecord } from "../headless/is-record.ts";
import type { FetchLike } from "../live/index.ts";
import { appUserOf, type DeviceSession, type NativeAppUser } from "./native-session.ts";
import { createBearerFetch, NetworkUnreachableError } from "./server-access.ts";

export const DEVICE_SESSION_PATH = "/api/auth/session/device";
export const RENEW_SESSION_PATH = "/api/auth/session/renew";

/** Below this rest a token is renewed when the app comes back to the foreground. */
export const RENEW_AHEAD_MS = 60 * 60 * 1000;

export type TokenClaims = {
  readonly sessionId?: string;
  readonly expiresAtMs?: number;
};

function base64UrlToText(segment: string): string | undefined {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  try {
    return globalThis.atob(padded);
  } catch {
    return undefined;
  }
}

/** Reads `jti` and `exp` from the token without checking its signature; only the server decides whether it is valid. */
export function tokenClaimsOf(token: string): TokenClaims {
  const payload = token.split(".")[1];
  if (payload === undefined) return {};
  const text = base64UrlToText(payload);
  if (text === undefined) return {};
  let claims: unknown;
  try {
    claims = JSON.parse(text);
  } catch {
    return {};
  }
  if (!isRecord(claims)) return {};
  const jti = claims["jti"];
  const exp = claims["exp"];
  return {
    ...(typeof jti === "string" && jti !== "" && { sessionId: jti }),
    ...(typeof exp === "number" && Number.isFinite(exp) && { expiresAtMs: exp * 1000 }),
  };
}

export function isTokenExpired(token: string, nowMs: number): boolean {
  const { expiresAtMs } = tokenClaimsOf(token);
  return expiresAtMs !== undefined && expiresAtMs <= nowMs;
}

export function tokenNeedsRenewal(token: string, nowMs: number): boolean {
  const { expiresAtMs } = tokenClaimsOf(token);
  return expiresAtMs !== undefined && expiresAtMs - nowMs < RENEW_AHEAD_MS;
}

/** Whether both tokens belong to the same sign-in; tokens without a session id never do. */
export function isSameSession(first: string | undefined, second: string | undefined): boolean {
  if (first === undefined || second === undefined) return false;
  const { sessionId } = tokenClaimsOf(first);
  return sessionId !== undefined && sessionId === tokenClaimsOf(second).sessionId;
}

/** The session's absolute end has passed (or cannot be read): also without network nobody gets in on it. */
export function isDeviceSessionOver(device: DeviceSession, nowMs: number): boolean {
  return !(Date.parse(device.expiresAt) > nowMs);
}

function jsonPost(body: unknown): RequestInit {
  return {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  };
}

/**
 * Asks the server for a device secret right after an interactive sign-in. Undefined when the server
 * has no such route, refuses, or cannot be reached: the app then keeps today's token-only session.
 */
export async function registerDeviceSession(options: {
  readonly serverUrl: string;
  readonly token: string;
  readonly user: NativeAppUser;
  readonly send?: FetchLike;
}): Promise<DeviceSession | undefined> {
  const { sessionId } = tokenClaimsOf(options.token);
  if (sessionId === undefined) return undefined;
  const fetchWithToken = createBearerFetch(() => options.token, options.send);
  try {
    const response = await fetchWithToken(
      `${options.serverUrl}${DEVICE_SESSION_PATH}`,
      jsonPost({}),
    );
    if (!response.ok) return undefined;
    const body: unknown = await response.json().catch(() => null);
    if (!isRecord(body) || body["isSuccess"] !== true) return undefined;
    const deviceSecret = body["deviceSecret"];
    const expiresAt = body["expiresAt"];
    if (typeof deviceSecret !== "string" || deviceSecret === "") return undefined;
    if (typeof expiresAt !== "string") return undefined;
    return { sessionId, deviceSecret, user: options.user, expiresAt };
  } catch {
    return undefined;
  }
}

export type RenewResult =
  | { readonly kind: "renewed"; readonly token: string; readonly device: DeviceSession }
  /** The server answered 401, or the session passed its absolute end. */
  | { readonly kind: "refused" }
  /** No network, a server error or an answer that cannot be read: the session stays. */
  | { readonly kind: "unreachable" };

const UNREACHABLE: RenewResult = { kind: "unreachable" };

export async function renewDeviceSession(options: {
  readonly serverUrl: string;
  readonly device: DeviceSession;
  readonly send?: FetchLike;
  readonly nowMs?: number;
}): Promise<RenewResult> {
  if (isDeviceSessionOver(options.device, options.nowMs ?? Date.now())) return { kind: "refused" };
  const send = options.send ?? globalThis.fetch;
  let response: Response;
  try {
    response = await send(
      `${options.serverUrl}${RENEW_SESSION_PATH}`,
      jsonPost({
        sessionId: options.device.sessionId,
        deviceSecret: options.device.deviceSecret,
      }),
    );
  } catch {
    return UNREACHABLE;
  }
  if (response.status === 401) return { kind: "refused" };
  if (!response.ok) return UNREACHABLE;
  const body: unknown = await response.json().catch(() => null);
  if (!isRecord(body) || body["isSuccess"] !== true) return UNREACHABLE;
  const token = body["token"];
  const deviceSecret = body["deviceSecret"];
  const user = appUserOf(body["user"]);
  if (typeof token !== "string" || token === "") return UNREACHABLE;
  if (typeof deviceSecret !== "string" || deviceSecret === "" || user === undefined) {
    return UNREACHABLE;
  }
  return {
    kind: "renewed",
    token,
    device: {
      ...options.device,
      deviceSecret,
      // The answer has no name or address; the account row keeps the stored ones, also offline.
      user: { ...options.device.user, ...user },
    },
  };
}

export type RenewOutcome = "renewed" | "refused" | "unreachable" | "no-device-session";

/** Parallel callers share the running call; the next call after it settled starts a new one. */
export function singleFlight<T>(run: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () => {
    pending ??= run().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

/**
 * A fetch that answers a 401 by renewing the session once and repeating the request with the new
 * token. A request sent before a renewal that finished meanwhile is only repeated. When the renewal
 * cannot reach the server the request fails like a network error, so no caller ends the session.
 * It is never repeated under another sign-in: what one person sent must not be written as the next.
 */
export function createRenewingFetch(options: {
  readonly send: FetchLike;
  readonly getToken: () => string | undefined;
  readonly renew: () => Promise<RenewOutcome>;
}): FetchLike {
  const { send, getToken, renew } = options;
  return async (input, init) => {
    const sentWith = getToken();
    // Work left over from a session that ended: never sent without a person either.
    if (sentWith === undefined)
      throw new NetworkUnreachableError("The session of this request has ended");
    const response = await send(input, init);
    if (response.status !== 401) return response;
    const outcome = getToken() === sentWith ? await renew() : "renewed";
    if (outcome === "renewed" && isSameSession(sentWith, getToken())) return send(input, init);
    if (outcome === "unreachable")
      throw new NetworkUnreachableError("Session renewal could not reach the server");
    return response;
  };
}
