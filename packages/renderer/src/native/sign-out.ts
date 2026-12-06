import type { NativeFetch } from "./server-access.ts";

/** Revokes the server session. Never throws: a failed call must not keep the user signed in. */
export async function revokeServerSession(options: {
  readonly serverUrl: string;
  readonly fetchWithToken: NativeFetch;
}): Promise<void> {
  try {
    await options.fetchWithToken(`${options.serverUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Accept: "application/json" },
    });
  } catch {
    // The session ends locally either way.
  }
}
