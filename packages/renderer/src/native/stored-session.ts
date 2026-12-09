import type { FetchLike } from "../live/index.ts";
import { identityOf, type NativeSession } from "./native-session.ts";
import { createBearerFetch } from "./server-access.ts";
import type { NativeSecureStorage } from "./system-controls.ts";

// Keychain and keystore backends accept only these characters in a key.
function storageKeyOf(serverUrl: string): string {
  return `kumiko.session.${serverUrl.replace(/[^A-Za-z0-9._-]/g, "_")}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function userOf(body: unknown): NativeSession["user"] | undefined {
  if (!isRecord(body) || body["isSuccess"] !== true || !isRecord(body["user"])) return undefined;
  const { id, roles } = body["user"];
  if (typeof id !== "string" || !Array.isArray(roles)) return undefined;
  if (!roles.every((role) => typeof role === "string")) return undefined;
  return { id, roles, ...identityOf(body["user"]) };
}

/** Only the token is kept: the user and the roles come fresh from the server at every start. */
export async function saveStoredToken(
  storage: NativeSecureStorage,
  serverUrl: string,
  token: string,
): Promise<void> {
  try {
    await storage.setItem(storageKeyOf(serverUrl), token);
  } catch {
    // Without the entry the next start asks for the sign-in again; the running session is unaffected.
  }
}

export async function clearStoredToken(
  storage: NativeSecureStorage,
  serverUrl: string,
): Promise<void> {
  try {
    await storage.removeItem(storageKeyOf(serverUrl));
  } catch {
    // A leftover entry is refused by the server on the next start and dropped then.
  }
}

export type RestoredSession =
  | { readonly kind: "restored"; readonly session: NativeSession }
  | { readonly kind: "expired" }
  | { readonly kind: "none" };

const NO_SESSION: RestoredSession = { kind: "none" };

/**
 * The session for the stored token, with the user as the server sees it now. A 401 deletes the
 * entry and reports "expired"; no token, no network or a server error keeps the entry (the next
 * start tries again) and reports "none".
 */
export async function restoreStoredSession(
  storage: NativeSecureStorage,
  serverUrl: string,
  send?: FetchLike,
): Promise<RestoredSession> {
  let token: string | undefined;
  try {
    token = await storage.getItem(storageKeyOf(serverUrl));
  } catch {
    return NO_SESSION;
  }
  if (token === undefined || token === "") return NO_SESSION;
  const fetchWithToken = createBearerFetch(() => token, send);
  let response: Response;
  try {
    response = await fetchWithToken(`${serverUrl}/api/auth/session`, {
      headers: { Accept: "application/json" },
    });
  } catch {
    return NO_SESSION;
  }
  if (response.status === 401) {
    await clearStoredToken(storage, serverUrl);
    return { kind: "expired" };
  }
  if (!response.ok) return NO_SESSION;
  const user = userOf(await response.json().catch(() => null));
  return user === undefined ? NO_SESSION : { kind: "restored", session: { token, user } };
}
