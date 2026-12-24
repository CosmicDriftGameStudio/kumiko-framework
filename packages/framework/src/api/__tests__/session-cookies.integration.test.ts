// Session cookies through the real server: names, attributes, what is expired along with them, and
// what a request with them is worth. `secureCookies` forces Secure, so NODE_ENV stays "test".

import { describe, expect, test } from "bun:test";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack, TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { CSRF_HEADER_NAME } from "../auth-middleware.ts";
import { AUTH_COOKIE_BASE, CSRF_COOKIE_BASE, HOST_COOKIE_PREFIX } from "../session-cookies.ts";
import {
  type ApiCall,
  dispatch,
  newClientIp,
  okBody,
  refusalOf,
  send,
  TENANT,
  withStack,
} from "./api-stage.ts";

const HOST_AUTH = `${HOST_COOKIE_PREFIX}${AUTH_COOKIE_BASE}`;
const HOST_CSRF = `${HOST_COOKIE_PREFIX}${CSRF_COOKIE_BASE}`;
const APP = "https://app.example.eu";
const ADMIN_APP = "https://admin.example.eu";
const UNAUTHENTICATED = "401 missing_token auth.errors.missingToken";

const feature = defineFeature("cookies", (r) => {
  r.writeHandler({
    name: "login",
    schema: z.object({ email: z.string(), password: z.string() }),
    handler: async () => ({
      isSuccess: true,
      data: { kind: "auth-session", session: TestUsers.user },
    }),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 1000, windowSeconds: 60 },
  });
  const empty = z.object({});
  r.writeHandler(probeWriteHandler("ping", empty, async () => ({}), ["User"]));
  const roles = ["anonymous", "User"];
  const whoami = probeWriteHandler("whoami", empty, async (_ctx, _payload, user) => user, roles);
  r.writeHandler(whoami);
});

const plainAuth = {
  membershipQuery: "tenant:query:memberships",
  loginHandler: "cookies:write:login",
};
const secureAuth = { ...plainAuth, secureCookies: true };
const domainAuth = { ...secureAuth, cookieDomain: "example.eu", allowedOrigins: [ADMIN_APP] };
const optionsOf = (authConfig: NonNullable<TestStackOptions["authConfig"]>) => ({
  features: [feature],
  authConfig,
});

const login = (stack: TestStack) =>
  send(stack, "POST /api/auth/login", {
    forwardedFor: newClientIp(),
    body: { email: "a@b.c", password: "pw" },
  });

/** The cookies a login leaves in the browser, each as "name=value". */
async function signIn(stack: TestStack) {
  const kept = (await login(stack)).headers
    .getSetCookie()
    .filter((header) => !/Max-Age=0/i.test(header))
    .map((header) => header.split(";")[0] ?? "");
  expect(kept).toHaveLength(2);
  const [auth = "", csrf = ""] = kept;
  expect([auth, csrf]).toEqual([
    expect.stringMatching(/kumiko_auth=.+/),
    expect.stringMatching(/kumiko_csrf=.+/),
  ]);
  const csrfHeader = { [CSRF_HEADER_NAME]: csrf.slice(csrf.indexOf("=") + 1) };
  return { auth, csrf, csrfHeader };
}

const ping = (stack: TestStack, headers: ApiCall["headers"], handler = "ping") =>
  dispatch(stack, "write", `cookies:write:${handler}`, {}, { headers });

/** The Set-Cookie headers in order, each like "expire kumiko_auth of example.eu, Secure". */
function cookieChanges(response: Response): string[] {
  return response.headers.getSetCookie().map((header) => {
    expect(header).toMatch(/;\s*Path=\/(;|$)/i);
    const verb = /Max-Age=0/i.test(header) ? "expire" : "set";
    const domain = /Domain=([^;]+)/i.exec(header)?.[1];
    const change = `${verb} ${header.split("=")[0]}${domain ? ` of ${domain}` : ""}`;
    return /;\s*Secure/i.test(header) ? `${change}, Secure` : change;
  });
}

const authAndCsrf = (verb: "expire" | "set", prefix = "", suffix = "") =>
  [AUTH_COOKIE_BASE, CSRF_COOKIE_BASE].map((name) => `${verb} ${prefix}${name}${suffix}`);
const EXPIRE_PLAIN = authAndCsrf("expire");
const EXPIRE_HOST = authAndCsrf("expire", HOST_COOKIE_PREFIX, ", Secure");
const SET_PLAIN = authAndCsrf("set");

describe("cookies of one host, over HTTPS", () => {
  const stack = setupTestStackForSuite(() => optionsOf(secureAuth));

  test("login sets __Host- cookies and expires the names of before", async () => {
    const answer = await login(stack);
    expect(cookieChanges(answer)).toEqual(
      [EXPIRE_PLAIN, authAndCsrf("set", HOST_COOKIE_PREFIX, ", Secure")].flat(),
    );
    expect(await refusalOf(answer)).toBe("200");
  });

  test("they sign the request in, and a write needs the CSRF header", async () => {
    const { auth, csrf, csrfHeader } = await signIn(stack);
    const Cookie = `${auth}; ${csrf}`;
    expect(await refusalOf(await ping(stack, { Cookie, ...csrfHeader }))).toBe("200");
    expect(await refusalOf(await ping(stack, { Cookie }))).toBe(
      "403 csrf_token_mismatch auth.errors.csrfTokenMismatch",
    );
  });

  test("the auth cookie of before is worth nothing", async () => {
    const token = await stack.jwt.sign(TestUsers.user);
    const Cookie = `${AUTH_COOKIE_BASE}=${token}; ${CSRF_COOKIE_BASE}=c`;
    const answer = await ping(stack, { Cookie, [CSRF_HEADER_NAME]: "c" });
    expect(await refusalOf(answer)).toBe(UNAUTHENTICATED);
  });

  test("it does not count as a second one next to the __Host- cookie", async () => {
    const { auth, csrf, csrfHeader } = await signIn(stack);
    const Cookie = `${AUTH_COOKIE_BASE}=old; ${auth}; ${csrf}`;
    expect(await refusalOf(await ping(stack, { Cookie, ...csrfHeader }))).toBe("200");
  });

  test("logout expires every variant", async () => {
    const { auth, csrf, csrfHeader } = await signIn(stack);
    const headers = { Cookie: `${auth}; ${csrf}`, ...csrfHeader };
    const answer = await send(stack, "POST /api/auth/logout", { headers });
    expect(cookieChanges(answer)).toEqual([EXPIRE_HOST, EXPIRE_PLAIN].flat());
    expect(await refusalOf(answer)).toBe("200");
  });

  test.each([
    ["auth", HOST_AUTH],
    // Not a CSRF mismatch: the browser could never get out of that by itself.
    ["csrf", HOST_CSRF],
  ])("a doubled %s cookie signs nobody in and expires every variant", async (_kind, name) => {
    const { auth, csrf, csrfHeader } = await signIn(stack);
    const Cookie = `${auth}; ${csrf}; ${name}=stale`;
    const answer = await ping(stack, { Cookie, ...csrfHeader });
    expect(cookieChanges(answer)).toEqual([EXPIRE_HOST, EXPIRE_PLAIN].flat());
    expect(await refusalOf(answer)).toBe(UNAUTHENTICATED);
  });

  test("a doubled auth cookie makes a visitor where visitors are allowed", async () => {
    const options = { ...optionsOf(secureAuth), anonymousAccess: { defaultTenantId: TENANT } };
    await withStack(options, async (openStack) => {
      const { auth, csrf, csrfHeader } = await signIn(openStack);
      const Cookie = `${auth}; ${auth}; ${csrf}`;
      const answer = await ping(openStack, { Cookie, ...csrfHeader }, "whoami");
      expect(cookieChanges(answer)).toEqual([EXPIRE_HOST, EXPIRE_PLAIN].flat());
      expect(await okBody(answer)).toMatchObject({ data: { roles: ["anonymous"] } });
    });
  });

  test("publicOrigin turns the Origin guard on, for that origin and the host asked", async () => {
    await withStack(optionsOf({ ...secureAuth, publicOrigin: APP }), async (guarded) => {
      const { auth, csrf, csrfHeader } = await signIn(guarded);
      const session = { Cookie: `${auth}; ${csrf}`, ...csrfHeader };
      const from = async (headers: Record<string, string>) =>
        refusalOf(await ping(guarded, { ...session, ...headers }));
      expect(await from({ Origin: APP })).toBe("200");
      const ownHost = { Host: "custom.example.com", Origin: "https://custom.example.com" };
      expect(await from(ownHost)).toBe("200");
      expect(await from({ Origin: "https://tenant.example.eu" })).toBe(
        "403 origin_not_allowed auth.errors.originNotAllowed",
      );
    });
  });
});

describe("cookies shared by a domain", () => {
  const stack = setupTestStackForSuite(() => optionsOf(domainAuth));
  const EXPIRE_DOMAIN = authAndCsrf("expire", "", " of example.eu");
  const EXPIRE_EVERYWHERE = [EXPIRE_PLAIN, EXPIRE_HOST, EXPIRE_DOMAIN].flat();

  test("login sets them without the prefix and expires leftover __Host- cookies", async () => {
    expect(cookieChanges(await login(stack))).toEqual(
      [EXPIRE_PLAIN, EXPIRE_HOST, authAndCsrf("set", "", " of example.eu, Secure")].flat(),
    );
  });

  test("they sign the request in, and logout expires them with the __Host- ones", async () => {
    const { auth, csrf, csrfHeader } = await signIn(stack);
    const headers = { Origin: ADMIN_APP, Cookie: `${auth}; ${csrf}`, ...csrfHeader };
    expect(await refusalOf(await ping(stack, headers))).toBe("200");
    const answer = await send(stack, "POST /api/auth/logout", { headers });
    expect(cookieChanges(answer)).toEqual(EXPIRE_EVERYWHERE);
    expect(await refusalOf(answer)).toBe("200");
  });

  test("a doubled auth cookie expires the variants of the domain and of the host", async () => {
    const { auth, csrf, csrfHeader } = await signIn(stack);
    const headers = { Origin: ADMIN_APP, Cookie: `${auth}; ${auth}; ${csrf}`, ...csrfHeader };
    const answer = await ping(stack, headers);
    expect(cookieChanges(answer)).toEqual(EXPIRE_EVERYWHERE);
    expect(await refusalOf(answer)).toBe(UNAUTHENTICATED);
  });
});

describe("cookies without further options", () => {
  const stack = setupTestStackForSuite(() => optionsOf(plainAuth));
  const session = (call: ApiCall) => send(stack, "GET /api/auth/session", call);

  test("login sets plain names and only expires leftover __Host- cookies", async () => {
    expect(cookieChanges(await login(stack))).toEqual([EXPIRE_HOST, SET_PLAIN].flat());
  });

  test("GET /api/auth/session answers with the user exactly as login did", async () => {
    const { token, user } = await (await login(stack)).json();
    expect(user).toBeObject();
    expect(await okBody(await session({ token }))).toEqual({ isSuccess: true, user });
  });

  test("GET /api/auth/session refuses no token and one the server did not sign", async () => {
    expect(await refusalOf(await session({}))).toBe(UNAUTHENTICATED);
    expect(await refusalOf(await session({ token: "not.a.token" }))).toBe(
      "401 invalid_token auth.errors.invalidToken",
    );
  });
});

// A cookie without a Domain attribute does not replace one of the domain that was used before.
describe("cookies of domains no longer used", () => {
  test("login expires them before it sets the new ones", async () => {
    const options = optionsOf({ ...plainAuth, retiredCookieDomains: ["example.com"] });
    await withStack(options, async (stack) => {
      expect(cookieChanges(await login(stack))).toEqual(
        [EXPIRE_HOST, authAndCsrf("expire", "", " of example.com"), SET_PLAIN].flat(),
      );
    });
  });

  test("logout expires them for every such domain", async () => {
    const retiredCookieDomains = ["example.com", ".old.example.org"];
    await withStack(optionsOf({ ...plainAuth, retiredCookieDomains }), async (stack) => {
      const answer = await send(stack, "POST /api/auth/logout", { as: TestUsers.user });
      expect(cookieChanges(answer)).toEqual(
        [
          EXPIRE_PLAIN,
          EXPIRE_HOST,
          authAndCsrf("expire", "", " of example.com"),
          authAndCsrf("expire", "", " of .old.example.org"),
        ].flat(),
      );
      expect(await refusalOf(answer)).toBe("200");
    });
  });
});
