import type { FetchLike } from "../live/index.ts";
import { createBearerFetch } from "./server-access.ts";

async function postLogout(serverUrl: string, send: FetchLike): Promise<Response> {
  return send(`${serverUrl}/api/auth/logout`, {
    method: "POST",
    headers: { Accept: "application/json" },
  });
}

/**
 * Revokes the server session. Never throws: a failed call must not keep the user signed in.
 * A refused token is renewed once for this call alone, otherwise the device secret of an
 * expired token would stay valid on the server until the session's absolute end.
 */
export async function revokeServerSession(options: {
  readonly serverUrl: string;
  readonly fetchWithToken: FetchLike;
  readonly renewToken?: () => Promise<string | undefined>;
  readonly send?: FetchLike;
}): Promise<void> {
  try {
    const response = await postLogout(options.serverUrl, options.fetchWithToken);
    if (response.status !== 401) return;
    const renewed = await options.renewToken?.();
    if (renewed === undefined) return;
    await postLogout(
      options.serverUrl,
      createBearerFetch(() => renewed, options.send),
    );
  } catch {
    // The session ends locally either way.
  }
}
