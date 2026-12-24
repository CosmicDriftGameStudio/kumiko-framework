// Login link: an app issues one for an existing account without a mail, or its owner requests one.
// It signs in once, and no answer tells whether an address has an account.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  outcomeOf,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { Account, AccountOptions } from "../../__tests__/account-stage.ts";
import { revokeAllUserCredentials } from "../../auth-foundation/credential-revoker.ts";
import { credentialsChangedSince } from "../../shared/index.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { withinAccountMailBudget } from "../handlers/request-login-link.write.ts";
import { LOGIN_LINK_REQUESTED_EVENT_QN } from "../login-link-requested-event.ts";
import { AuthErrors, AuthHandlers, LOGIN_LINK_SESSION_EXCHANGE_METHOD } from "../web/constants.ts";
import { answerOf, authStackForSuite, unusedEmail } from "./auth-stage.ts";

const LINK_PAGE = "https://app.example.com/login/link";
const LANDING_PATH = "/dealer/offers";

const withFactor = new Set<string>();
// A claim removes the factors of an unconfirmed account and marks its credentials as changed at
// once, while its row writes are still uncommitted; the stub follows that mark.
const factorGoneOnceChangedSince = new Map<string, number>();

const { stack, post, postFrom, sentMails, mailedToken, tokenMailedBy, accountInNewTenant } =
  authStackForSuite({
    now: "2027-01-10T08:00:00Z",
    mails: true,
    auth: {
      loginLink: { appUrl: LINK_PAGE, tokenTtlMinutes: 60, landingPath: LANDING_PATH },
      mfaStatusChecker: async (_ctx, userId) => {
        const since = factorGoneOnceChangedSince.get(userId);
        const claimed =
          since !== undefined && (await credentialsChangedSince(stack.redis.redis, userId, since));
        if (claimed || !withFactor.has(userId)) return { required: false };
        return { required: true, challengeToken: "challenge-for-test" };
      },
    },
  });

const unconfirmedAccount = (options?: AccountOptions) =>
  accountInNewTenant({ emailVerified: false, ...options });
const restrict = ({ id }: Account) =>
  updateUserViaEventStore(stack.db, id, { status: USER_STATUS.Restricted });
const revokeCredentials = ({ id }: Account) =>
  revokeAllUserCredentials(stack.registry, stack.db, id, { redis: stack.redis.redis });
const userRow = async ({ id }: Account) => (await selectMany(stack.db, userTable, { id }))[0];

function advanceClock(step: { hours?: number; minutes?: number; seconds?: number }): void {
  if (!stack.clock) throw new Error("test stack has no manual clock");
  stack.clock.advance(step);
}

// The system identity exists in-process only; no session carries it.
const issueLink = (userId: string, tenantId: Account["tenantId"]) =>
  stack.dispatcher.write(AuthHandlers.issueLoginLink, { userId }, createSystemUser(tenantId));

async function issuedUrl({ id, tenantId }: Account): Promise<URL> {
  const result = await issueLink(id, tenantId);
  if (!result.isSuccess) throw new Error("issue-login-link failed");
  return new URL((result.data as { url: string }).url);
}

function tokenOf(url: URL): string {
  const token = url.searchParams.get("token");
  if (!token) throw new Error("issued url carries no token");
  return token;
}
const issuedToken = async (account: Account) => tokenOf(await issuedUrl(account));

const request = (payload: object) => post("request-login-link", payload);
const requestedToken = ({ email }: Account) => tokenMailedBy(() => request({ email }));
const redeem = (token: string) =>
  post("session-exchange", { method: LOGIN_LINK_SESSION_EXCHANGE_METHOD, payload: { token } });
const unknownToken = () => Buffer.from(crypto.randomUUID().repeat(2)).toString("base64url");

async function usedToken(account: Account): Promise<string> {
  const token = await issuedToken(account);
  expect((await redeem(token)).status).toBe(200);
  return token;
}

async function expectRefused(token: string): Promise<void> {
  const response = await redeem(token);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(await answerOf(response)).toBe(`422 ${AuthErrors.invalidLoginLink}`);
}

describe("signing in with a link", () => {
  test("the app issued works like a password login and sends no mail", async () => {
    const account = await unconfirmedAccount();
    const url = await issuedUrl(account);
    expect(url.href.startsWith(`${LINK_PAGE}?token=`)).toBe(true);
    expect(url.searchParams.get("returnTo")).toBe(LANDING_PATH);
    expect(sentMails).toHaveLength(0);

    const response = await redeem(tokenOf(url));

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("kumiko_auth");
    const { id, tenantId } = account;
    const { token, ...body } = await response.json();
    expect(body).toMatchObject({ isSuccess: true, user: { id, tenantId } });
    expect(token).toBeTypeOf("string");
  });

  test("works until one second before it expires", async () => {
    const token = await issuedToken(await unconfirmedAccount());
    advanceClock({ minutes: 59, seconds: 59 });
    expect((await redeem(token)).status).toBe(200);
  });

  test("works for the newest issued one, not for the one before", async () => {
    const account = await unconfirmedAccount();
    const first = await issuedToken(account);
    const second = await issuedToken(account);
    await expectRefused(first);
    expect((await redeem(second)).status).toBe(200);
  });

  test("works for an issued one next to the newest requested one", async () => {
    const account = await unconfirmedAccount();
    const issued = await issuedToken(account);
    const firstRequested = await requestedToken(account);
    const secondRequested = await requestedToken(account);

    await expectRefused(firstRequested);
    // A requested link claims the unconfirmed account, which revokes every open link, so the
    // issued one goes first.
    expect((await redeem(issued)).status).toBe(200);
    expect((await redeem(secondRequested)).status).toBe(200);
  });

  test.each<[string, (account: Account) => Promise<string>]>([
    ["is unknown", async () => "not-a-real-token"],
    ["was used", usedToken],
    [
      "expired",
      async (account) => {
        const token = await issuedToken(account);
        advanceClock({ hours: 1, seconds: 1 });
        return token;
      },
    ],
    [
      "belongs to a restricted account",
      async (account) => {
        await restrict(account);
        return issuedToken(account);
      },
    ],
    [
      "belongs to an account with a second factor",
      async (account) => {
        withFactor.add(account.id);
        return issuedToken(account);
      },
    ],
    [
      "is older than a revocation, also once the mark of that expired",
      async (account) => {
        const token = await issuedToken(account);
        await revokeCredentials(account);
        advanceClock({ hours: 25 });
        return token;
      },
    ],
    [
      "was mailed to an address the account no longer has",
      async (account) => {
        const token = await requestedToken(account);
        await updateUserViaEventStore(stack.db, account.id, { email: unusedEmail() });
        return token;
      },
    ],
  ])("is refused in the same way when it %s", async (_reason, deadToken) => {
    await expectRefused(await deadToken(await unconfirmedAccount()));
  });

  test("that is refused leaves a confirmed account as it was", async () => {
    const account = await accountInNewTenant({ passwordHash: "keep" });
    withFactor.add(account.id);
    await expectRefused(await requestedToken(account));
    expect((await userRow(account))?.["passwordHash"]).toBe("keep");
  });

  test("by mail claims an unconfirmed account even with a factor due", async () => {
    const account = await unconfirmedAccount();
    withFactor.add(account.id);
    factorGoneOnceChangedSince.set(account.id, Date.now());
    expect((await redeem(await requestedToken(account))).status).toBe(200);
    expect((await userRow(account))?.["emailVerified"]).toBe(true);
  });
});

describe("issuing a link", () => {
  test.each(["User", "SystemAdmin"])("is refused to a %s and sends no mail", async (role) => {
    const { id, tenantId } = await unconfirmedAccount();
    const caller = { id, tenantId, roles: [role] };
    const payload = { userId: id };
    const denied = await stack.http.writeErr(AuthHandlers.issueLoginLink, payload, caller);
    expect(denied.httpStatus).toBe(403);
    expect(sentMails).toHaveLength(0);
  });

  test("for an unknown account answers 404", async () => {
    const { tenantId } = await unconfirmedAccount();
    expect(await issueLink(crypto.randomUUID(), tenantId)).toMatchObject({
      isSuccess: false,
      error: { httpStatus: 404 },
    });
  });
});

describe("requesting a link", () => {
  test("answers a known and an unknown address the same, only the known one gets it", async () => {
    const { id, email } = await unconfirmedAccount();

    const known = await request({ email });
    const unknown = await request({ email: unusedEmail() });

    expect([known.status, unknown.status]).toEqual([200, 200]);
    const answer = await known.json();
    expect(answer.isSuccess).toBe(true);
    expect(await unknown.json()).toEqual(answer);
    expect(sentMails.map(({ to }) => to)).toEqual([email]);
    expect(JSON.stringify(answer)).not.toContain(mailedToken());
    const response = await redeem(mailedToken());
    expect(response.status).toBe(200);
    expect((await response.json()).user.id).toBe(id);
  });

  test("answers a dead link and an unknown token the same, the owner gets a new one", async () => {
    const account = await unconfirmedAccount();
    const dead = await request({ token: await usedToken(account) });
    const unknown = await request({ token: unknownToken() });

    expect([dead.status, unknown.status]).toEqual([200, 200]);
    expect(await dead.json()).toEqual(await unknown.json());
    expect(sentMails.map(({ to }) => to)).toEqual([account.email]);
    expect((await redeem(mailedToken())).status).toBe(200);
  });

  test("answers a restricted account the same, without a mail", async () => {
    const account = await unconfirmedAccount();
    await restrict(account);
    const response = await request({ email: account.email });
    expect(response.status).toBe(200);
    expect((await response.json()).isSuccess).toBe(true);
    expect(sentMails).toHaveLength(0);
  });

  test("by token is limited per account, however many old tokens there are", async () => {
    const { id } = await unconfirmedAccount();
    const allowed: boolean[] = [];
    for (let attempt = 0; attempt < 11; attempt++) {
      allowed.push(await withinAccountMailBudget(stack.redis.redis, id));
    }
    expect(allowed).toEqual([...Array(10).fill(true), false]);
  });

  test("gives that counter an expiry even if an interrupted count left it without", async () => {
    const { redis } = stack.redis;
    const { id } = await unconfirmedAccount();
    const key = `login-link:token-requests:${id}`;
    await redis.set(key, "3");
    expect(await redis.ttl(key)).toBe(-1);
    expect(await withinAccountMailBudget(redis, id)).toBe(true);
    expect(await redis.ttl(key)).toBeGreaterThan(0);
  });
});

describe("the event of a requested link", () => {
  const recorded = () => storedEvents(stack.db, { type: LOGIN_LINK_REQUESTED_EVENT_QN });
  async function recordedBy(...payloads: object[]) {
    const before = (await recorded()).length;
    for (const payload of payloads) expect((await request(payload)).status).toBe(200);
    return (await recorded()).slice(before).map(({ payload }) => payload);
  }

  // The payload is compared as a whole: the address must never be in it.
  test.each([
    ["with its source", { source: "weekly-46" }, { source: "weekly-46" }],
    ["without a source", {}, {}],
    ["without an invalid source, which still gets the mail", { source: "not valid!" }, {}],
  ])("names the account %s", async (_title, sent, stored) => {
    const { id: userId, email } = await unconfirmedAccount();
    expect(await recordedBy({ email, ...sent })).toEqual([{ userId, ...stored }]);
    expect(sentMails).toHaveLength(1);
  });

  test("names the account and the source for a request by the token of a dead link", async () => {
    const account = await unconfirmedAccount();
    const token = await usedToken(account);
    const events = await recordedBy({ token, source: "weekly-47" });
    expect(events).toEqual([{ userId: account.id, source: "weekly-47" }]);
    expect(sentMails).toHaveLength(1);
  });

  test("is missing for an unknown address, an unknown token and a restricted account", async () => {
    const restricted = await unconfirmedAccount();
    await restrict(restricted);
    const events = await recordedBy(
      { email: unusedEmail() },
      { email: restricted.email },
      { token: unknownToken(), source: "weekly-46" },
    );
    expect(events).toEqual([]);
    expect(sentMails).toHaveLength(0);
  });
});

describe("looking at a link before signing in", () => {
  async function lookAt(token: string) {
    const response = await post("login-link-info", { token });
    expect(response.status).toBe(200);
    const text = await response.text();
    return { text, data: JSON.parse(text).data };
  }

  test("shows the account name and the expiry, not the address, and does not use it", async () => {
    // Its tenant has no row, so there is no tenant name to show instead.
    const tenants = [crypto.randomUUID()];
    const account = await unconfirmedAccount({ displayName: "dora", tenants });
    const token = await issuedToken(account);

    const { text, data } = await lookAt(token);

    expect(data).toMatchObject({ state: "valid", accountName: "dora" });
    expect(data.expiresAt).toBeTypeOf("string");
    expect(text).not.toContain(account.email);
    expect((await lookAt(token)).data.state).toBe("valid");
    expect((await redeem(token)).status).toBe(200);
  });

  test("tells an unknown one like an expired one, without an address", async () => {
    const account = await unconfirmedAccount();
    const token = await issuedToken(account);
    advanceClock({ hours: 1, seconds: 1 });
    const expired = await lookAt(token);
    expect(expired.data.state).toBe("expired");
    expect(expired.text).not.toContain(account.email);
    expect((await lookAt(unknownToken())).data.state).toBe("expired");
  });

  test("shows the address of a used one only masked", async () => {
    const token = await usedToken(await unconfirmedAccount({ email: "florian@example.es" }));
    const { text, data } = await lookAt(token);
    expect(data).toMatchObject({ state: "expired", maskedEmail: "f***@e***.es" });
    expect(text).not.toContain("florian@example.es");
  });

  test("shows no mask for a restricted account, which gets no new link either", async () => {
    const account = await unconfirmedAccount();
    const token = await usedToken(account);
    await restrict(account);
    expect((await lookAt(token)).data.maskedEmail).toBeUndefined();
    await request({ token });
    expect(sentMails).toHaveLength(0);
  });

  test("tells a replaced one like an unknown one after a revocation and its mark", async () => {
    const account = await unconfirmedAccount();
    const replaced = await issuedToken(account);
    await issuedToken(account);
    await revokeCredentials(account);
    advanceClock({ hours: 25 });

    expect((await lookAt(replaced)).data).toEqual((await lookAt(unknownToken())).data);
    await request({ token: replaced });
    expect(sentMails).toHaveLength(0);
  });
});

// The user row holds ciphertext here, so the link has to be bound to the decrypted address.
describe("a link issued to be used on opening", () => {
  async function redirectToken({ id, tenantId }: Account): Promise<string> {
    const result = await stack.dispatcher.write(
      AuthHandlers.issueLoginLink,
      { userId: id, redeemOnOpen: true },
      createSystemUser(tenantId),
    );
    if (!result.isSuccess) throw new Error("issue-login-link failed");
    return tokenOf(new URL((result.data as { url: string }).url));
  }
  const infoOf = async (token: string) =>
    (await (await post("login-link-info", { token })).json()).data;

  test("says so in its info, not in the URL, and still works once", async () => {
    const token = await redirectToken(await unconfirmedAccount());

    expect(await infoOf(token)).toMatchObject({ state: "valid", redeemOnOpen: true });
    expect((await redeem(token)).status).toBe(200);
    await expectRefused(token);
  });

  test("lives 60 seconds, although the configured lifetime is an hour", async () => {
    const token = await redirectToken(await unconfirmedAccount());
    advanceClock({ seconds: 61 });

    await expectRefused(token);
  });

  test("replaces only the redeem-on-open link before it", async () => {
    const account = await accountInNewTenant();
    const issued = await issuedToken(account);
    const mailed = await requestedToken(account);
    const first = await redirectToken(account);
    const second = await redirectToken(account);

    await expectRefused(first);
    for (const token of [second, issued, mailed]) expect((await redeem(token)).status).toBe(200);
  });

  test("outlives a link issued or mailed after it", async () => {
    const account = await accountInNewTenant();
    const token = await redirectToken(account);
    await issuedToken(account);
    await requestedToken(account);

    expect((await redeem(token)).status).toBe(200);
  });

  test("dies with every other link when the credentials are revoked", async () => {
    const account = await accountInNewTenant();
    const tokens = [
      await issuedToken(account),
      await requestedToken(account),
      await redirectToken(account),
    ];
    await revokeCredentials(account);

    for (const token of tokens) await expectRefused(token);
  });

  async function sessionCookieOf(account: Account): Promise<string> {
    const response = await redeem(await issuedToken(account));
    expect(response.status).toBe(200);
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  }
  const infoAs = async (cookie: string, payload: object) =>
    (await (await postFrom("10.20.0.1", "login-link-info", payload, { cookie })).json()).data;

  test("signs in on opening for the person already signed in", async () => {
    const account = await unconfirmedAccount();
    const cookie = await sessionCookieOf(account);
    const token = await redirectToken(account);

    expect(await infoAs(cookie, { token })).toMatchObject({ state: "valid", redeemOnOpen: true });
  });

  test("keeps the click for someone else who is signed in, whatever the body claims", async () => {
    const account = await unconfirmedAccount();
    const cookie = await sessionCookieOf(await unconfirmedAccount());
    const token = await redirectToken(account);

    for (const payload of [{ token }, { token, signedInUserId: account.id }]) {
      const info = await infoAs(cookie, payload);
      expect(info.state).toBe("valid");
      expect(info.redeemOnOpen).toBeUndefined();
    }
  });

  test("ignores a signed-in user claimed in the body of an anonymous call", async () => {
    const token = await redirectToken(await unconfirmedAccount());

    const response = await post("login-link-info", { token, signedInUserId: crypto.randomUUID() });

    expect((await response.json()).data.redeemOnOpen).toBe(true);
  });

  test("cannot be asked for by mail", async () => {
    const { email } = await unconfirmedAccount();

    const token = await tokenMailedBy(() => request({ email, redeemOnOpen: true }));

    const info = await infoOf(token);
    expect(info.state).toBe("valid");
    expect(info.redeemOnOpen).toBeUndefined();
  });
});

describe("a mailed link of an account with an encrypted address", () => {
  let kms: InMemoryKmsAdapter;
  beforeEach(() => {
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  });
  afterEach(() => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  });

  test.each<[string, string, (account: Account) => Promise<unknown>]>([
    [
      "works after an update that keeps the address",
      "200",
      ({ id, email }) => updateUserViaEventStore(stack.db, id, { email, displayName: "Renamed" }),
    ],
    [
      "is refused after a change of the address",
      `422 ${AuthErrors.invalidLoginLink}`,
      ({ id }) => updateUserViaEventStore(stack.db, id, { email: unusedEmail() }),
    ],
    [
      "is refused, without failing, after the key of the user was destroyed",
      `422 ${AuthErrors.invalidLoginLink}`,
      ({ id: userId }) => kms.eraseKey({ kind: "user", userId }),
    ],
  ])("%s", async (_title, answer, change) => {
    const account = await accountInNewTenant();
    const token = await requestedToken(account);
    await change(account);
    expect(await outcomeOf(await redeem(token))).toBe(answer);
  });
});

describe("without the loginLink option", () => {
  const plain = authStackForSuite();

  test.each([
    [AuthHandlers.issueLoginLink, { userId: crypto.randomUUID() }],
    [AuthHandlers.loginWithLink, { userId: crypto.randomUUID() }],
    [AuthHandlers.requestLoginLink, { email: "a@example.com" }],
  ])("%s does not exist", async (handler, payload) => {
    const user = createSystemUser(crypto.randomUUID());
    expect(await plain.stack.dispatcher.write(handler, payload, user)).toMatchObject({
      isSuccess: false,
      error: { httpStatus: 404 },
    });
  });
});
