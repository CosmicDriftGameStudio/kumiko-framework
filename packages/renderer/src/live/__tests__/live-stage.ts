import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createLiveDispatcher } from "../index.ts";

/** The live dispatcher of a browser session of `user`, answered by the routes of `stack` in memory.
 * The session cookies are signed here instead of coming from a login: what the login route sets is
 * covered by the auth-routes tests, not by these. */
export function liveSession(stack: TestStack, user: SessionUser, { sendsCsrf = true } = {}) {
  const csrfToken = generateToken();
  const request = async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("Cookie", `kumiko_auth=${await stack.jwt.sign(user)}; kumiko_csrf=${csrfToken}`);
    return stack.app.request(String(url), { ...init, headers });
  };
  return createLiveDispatcher({
    fetch: Object.assign(request, { preconnect: () => {} }),
    readCsrf: () => (sendsCsrf ? csrfToken : undefined),
  });
}
