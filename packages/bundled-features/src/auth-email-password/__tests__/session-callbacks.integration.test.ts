import { beforeEach, describe, expect, test } from "bun:test";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { PASSWORD, storedAccount } from "../../__tests__/account-stage.ts";
import { answerOf, authStackForSuite, bearer } from "./auth-stage.ts";

const noteEntity = createEntity({
  name: "note",
  table: "read_stale_tab_notes",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});
const notesFeature = defineFeature("stale-tab-notes", (r) => {
  r.crud(noteEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
    verbs: { update: false, delete: false },
  });
});

type Session = { sid: string; userId: string; tenantId: string; ip: string; userAgent: string };
const created: Session[] = [];
const revoked: string[] = [];

const { stack, signIn, switchTenant } = authStackForSuite({
  features: [notesFeature],
  authConfig: {
    sessionCreator: async ({ id: userId, tenantId }, meta) => {
      const sid = crypto.randomUUID();
      created.push({ sid, userId, tenantId, ...meta });
      return sid;
    },
    sessionRevoker: async (sid) => void revoked.push(sid),
    sessionChecker: async (sid) => (revoked.includes(sid) ? "revoked" : "live"),
  },
  trustedProxyHops: 1,
});

beforeEach(() => {
  created.length = 0;
  revoked.length = 0;
});

const ME = "user:query:user:me";
const queryMe = (token: string) =>
  stack.http.raw("POST", "/api/query", { type: ME, payload: {} }, bearer(token));

describe("a stored session", () => {
  test.each([
    [
      "the caller's address and browser",
      { "x-forwarded-for": "198.51.100.42", "user-agent": "Mozilla/5.0 SessionTest" },
      { ip: "198.51.100.42", userAgent: "Mozilla/5.0 SessionTest" },
    ],
    ["'unknown' without those headers", {}, { ip: "unknown", userAgent: "unknown" }],
  ])("starts with a login, is named in its token and keeps %s", async (_case, headers, meta) => {
    const { id: userId, tenantId, email } = await storedAccount(stack);
    const login = { email, password: PASSWORD };

    const response = await stack.http.raw("POST", "/api/auth/login", login, headers);

    expect(response.status).toBe(200);
    const { sub, jti = "" } = await stack.jwt.verify((await response.json()).token);
    expect(sub).toBe(userId);
    expect(created).toEqual([{ sid: jti, userId, tenantId, ...meta }]);
    expect(revoked).toEqual([]);
  });

  test("ends with the logout: its token is refused afterwards", async () => {
    const { token, claims } = await signIn(await storedAccount(stack));
    const logout = () => stack.http.raw("POST", "/api/auth/logout", undefined, bearer(token));

    expect((await logout()).status).toBe(200);

    expect(claims.jti).toBeString();
    expect(created.map(({ sid }) => sid)).toEqual([claims.jti ?? ""]);
    expect(revoked).toEqual([claims.jti ?? ""]);
    const replay = await logout();
    expect(replay.status).toBe(401);
    const error = { code: "session_invalid", details: { reason: "revoked" } };
    expect(await replay.json()).toMatchObject({ error });
  });

  test("is not ended by a logout without a token", async () => {
    expect((await stack.http.raw("POST", "/api/auth/logout")).status).toBe(401);
    expect(revoked).toEqual([]);
  });

  test("is replaced by one of the new tenant at a tenant switch", async () => {
    const tenants = [crypto.randomUUID(), crypto.randomUUID()] as const;
    const [tenantA, tenantB] = tenants;
    const { token, claims } = await signIn(await storedAccount(stack, { tenants }));

    const response = await switchTenant(token, tenantB);

    expect(response.status).toBe(200);
    const switched = await response.json();
    expect(switched.tenantId).toBe(tenantB);
    const { jti: newSid = "" } = await stack.jwt.verify(switched.token);
    const { jti: oldSid = "" } = claims;
    expect(newSid).not.toBe(oldSid);
    expect(created).toMatchObject([
      { sid: oldSid, tenantId: tenantA },
      { sid: newSid, tenantId: tenantB },
    ]);
    expect(revoked).toEqual([oldSid]);
  });

  test("is required: a token that names none is refused", async () => {
    const account = await storedAccount(stack);
    const answerWith = async (session: { sid?: string }) =>
      answerOf(await queryMe(await stack.jwt.sign({ ...account, ...session })));
    expect(await answerWith({})).toBe("401 no_sid");
    expect(await answerWith({ sid: crypto.randomUUID() })).toBe("200");
  });

  test("is opened once per user by the request helper of the test stack", async () => {
    const account = await storedAccount(stack);
    await stack.http.queryOk(ME, {}, account);
    await stack.http.queryOk(ME, {}, account);
    expect(created).toMatchObject([{ userId: account.id }]);
  });
});

// The cookie has moved to another tenant, the old tab still names the one it was opened in.
test("a write is saved only when the tab names the tenant of the session", async () => {
  const inA = userOfNewTenant(["User"]);
  const inB = userOfNewTenant(["User"]);
  const writeFrom = ({ tenantId }: typeof inA, title: string) =>
    stack.http.writeWithHeaders("stale-tab-notes:write:note:create", { title }, inB, {
      "X-Tenant": tenantId,
    });
  const titlesOf = async (user: typeof inA) => {
    const list = "stale-tab-notes:query:note:list";
    const { rows } = await stack.http.queryOk<{ rows: { title: string }[] }>(list, {}, user);
    return rows.map(({ title }) => title);
  };

  const stale = await writeFrom(inA, "Stale");
  expect(stale.status).toBe(400);
  const error = { code: "tenant_mismatch", i18nKey: "auth.errors.tenantMismatch" };
  expect(await stale.json()).toMatchObject({ error });
  expect([await titlesOf(inA), await titlesOf(inB)]).toEqual([[], []]);

  expect((await writeFrom(inB, "Fresh")).status).toBe(200);
  expect([await titlesOf(inA), await titlesOf(inB)]).toEqual([[], ["Fresh"]]);
});
