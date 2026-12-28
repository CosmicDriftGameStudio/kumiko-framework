import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { runStartChecks, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetBlindIndexKeyForTests,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { decodeJwt, exportPKCS8, generateKeyPair, SignJWT } from "jose";
import { postAnonymously } from "../../__tests__/account-stage.ts";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { runForgetCleanup } from "../../user-data-rights/run-forget-cleanup.ts";
import { UserDataRightsHandlers } from "../../user-data-rights/web/constants.ts";
import type { AppleSend } from "../apple-client.ts";
import { appleRevocationTable } from "../apple-revocation.ts";
import { AuthExternalIdentityHandlers } from "../constants.ts";
import { createAuthExternalIdentityFeature } from "../feature.ts";
import { readIdentityRows, systemDbOf } from "./identity-stack.ts";
import { AUDIENCE, createTestProvider, NONCE } from "./test-provider.ts";

const TENANT = testTenantId(2);
const JOB = "auth-external-identity:job:revoke-apple-sign-ins";
const provider = await createTestProvider();
const { privateKey } = await generateKeyPair("ES256", { extractable: true });
const signingKey = {
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: await exportPKCS8(privateKey),
};

type AppleCall = { readonly path: string; readonly form: Record<string, string> };
const calls: AppleCall[] = [];
let isAppleDown = false;

// Stands in for appleid.apple.com: the code names the refresh token it is exchanged for.
const fakeApple: AppleSend = async (url, init) => {
  const form = Object.fromEntries(new URLSearchParams(String(init.body)));
  const path = new URL(url).pathname;
  if (isAppleDown) return new Response(null, { status: 503 });
  calls.push({ path, form });
  if (path !== "/auth/token") return new Response(null, { status: 200 });
  const [subject, refreshToken] = String(form["code"]).split("|");
  const idToken = await new SignJWT({ sub: subject })
    .setProtectedHeader({ alg: "ES256" })
    .sign(privateKey);
  return Response.json({ refresh_token: refreshToken, id_token: idToken });
};

const featureOptions = {
  newAccountTenantId: TENANT,
  newAccountRoles: ["User"],
  apple: {
    audiences: [AUDIENCE],
    keys: provider.keys,
    revocation: { ...signingKey, send: fakeApple },
  },
};

const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    ...userDataRightsFeatures(),
    createAuthEmailPasswordFeature(),
    createAuthExternalIdentityFeature(featureOptions),
  ],
  anonymousAccess: { defaultTenantId: TENANT },
  authConfig: {
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
    sessionExchangeHandlers: { apple: AuthExternalIdentityHandlers.signIn },
  },
  jobs: {
    consumerLane: "worker",
    scheduleCronJobs: false,
    queueNamePrefix: "apple-revocation",
  },
}));
subjectKeysForEachTest();

beforeAll(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterAll(() => resetBlindIndexKeyForTests());
beforeEach(() => {
  calls.length = 0;
  isAppleDown = false;
});

const identityRows = () => readIdentityRows(stack);
const queued = () =>
  systemDbOf(stack)
    .global(appleRevocationTable)
    .selectMany<{ id: string; refreshToken: string }>({});
const revoked = () => calls.filter((call) => call.path === "/auth/revoke");

const signInPayload = async (subject: string, code?: string) => ({
  method: "apple",
  payload: {
    provider: "apple",
    identityToken: await provider.token("apple", { claims: { sub: subject } }),
    nonce: NONCE,
    ...(code !== undefined && { authorizationCode: code }),
  },
});

async function signIn(subject: string, refreshToken: string) {
  const response = await postAnonymously(
    stack,
    "/api/auth/session-exchange",
    await signInPayload(subject, `${subject}|${refreshToken}`),
  );
  expect(response.status).toBe(200);
  const { token } = (await response.json()) as { token: string };
  const row = (await identityRows()).slice(-1)[0];
  if (!row) throw new Error("sign-in created no identity row");
  return { token, row };
}

const write = (token: string, type: string, payload: object) =>
  stack.http.raw("POST", "/api/write", { type, payload }, { Authorization: `Bearer ${token}` });

async function deleteAccount(token: string): Promise<void> {
  const response = await write(token, UserDataRightsHandlers.requestDeletion, {});
  expect(response.status).toBe(200);
  const afterGracePeriod = Temporal.Now.instant().add({ hours: 24 * 400 });
  const run = await runForgetCleanup({
    db: stack.db,
    registry: stack.registry,
    now: afterGracePeriod,
  });
  expect(run.errors).toEqual([]);
}

async function runRevocationJob(): Promise<void> {
  const runner = stack.jobRunner;
  if (!runner) throw new Error("the stack runs no jobs");
  await runner.dispatch(JOB, {});
  await stack.drainJobs();
}

describe("Sign in with Apple revocation", () => {
  test("keeps the refresh token encrypted", async () => {
    const { row } = await signIn("apple-kept", "refresh-kept");

    expect(row.appleRefreshToken).toStartWith("kumiko-pii:");
    expect(row.appleRefreshToken).not.toContain("refresh-kept");
    const exchange = calls[0]?.form;
    expect(exchange?.["grant_type"]).toBe("authorization_code");
    expect(exchange?.["client_id"]).toBe(AUDIENCE);
    expect(decodeJwt(String(exchange?.["client_secret"]))).toMatchObject({
      iss: signingKey.teamId,
      sub: AUDIENCE,
      aud: "https://appleid.apple.com",
    });
  });

  test("deleting the account revokes the sign-in without any call of the app", async () => {
    const { token, row } = await signIn("apple-deleted", "refresh-deleted");

    await deleteAccount(token);
    expect((await identityRows()).some((r) => r.userId === row.userId)).toBe(false);
    await runRevocationJob();

    expect(revoked().map((call) => call.form["token"])).toContain("refresh-deleted");
    expect(revoked()[0]?.form["token_type_hint"]).toBe("refresh_token");
    expect(await queued()).toEqual([]);
  });

  test("with Apple down the account is deleted and the revocation is caught up later", async () => {
    const { token, row } = await signIn("apple-outage", "refresh-outage");
    isAppleDown = true;

    await deleteAccount(token);
    await runRevocationJob();

    expect((await identityRows()).some((r) => r.userId === row.userId)).toBe(false);
    expect(await queued()).toHaveLength(1);
    expect((await queued())[0]?.refreshToken).not.toContain("refresh-outage");

    isAppleDown = false;
    await runRevocationJob();

    expect(revoked().map((call) => call.form["token"])).toEqual(["refresh-outage"]);
    expect(await queued()).toEqual([]);
  });

  test("unlinking the Apple identity revokes it", async () => {
    const { token, row } = await signIn("apple-unlinked", "refresh-unlinked");
    // A second identity, so the last-method check lets the first one go.
    await write(token, AuthExternalIdentityHandlers.link, {
      ...(await signInPayload("apple-second", "apple-second|refresh-second")).payload,
    });

    const response = await write(token, AuthExternalIdentityHandlers.unlink, { id: row.id });
    expect(response.status).toBe(200);
    await runRevocationJob();

    expect(revoked().map((call) => call.form["token"])).toEqual(["refresh-unlinked"]);
  });

  test("an Apple sign-in without the authorization code is refused", async () => {
    const before = (await identityRows()).length;
    const response = await postAnonymously(
      stack,
      "/api/auth/session-exchange",
      await signInPayload("apple-codeless"),
    );

    expect(await response.text()).toContain("invalid_identity_token");
    expect((await identityRows()).length).toBe(before);
  });
});

describe("settings are checked at server start", () => {
  const appWith = (apple: object, extra: object = {}) =>
    createAuthExternalIdentityFeature({
      ...featureOptions,
      ...extra,
      apple: { audiences: [AUDIENCE], ...apple },
    });
  // what a server start does after validateBoot, which CI also runs without credentials
  const start = (apple: object, extra?: object) => () => {
    const features = [
      ...identityFeatures(),
      createAuthEmailPasswordFeature(),
      appWith(apple, extra),
    ];
    validateBoot(features);
    runStartChecks(features);
  };

  test("building the feature reads nothing; the start calls the functions", () => {
    let reads = 0;
    const revocation = () => {
      reads += 1;
      return signingKey;
    };
    const audiences = () => {
      reads += 1;
      return [AUDIENCE];
    };
    const feature = appWith({ audiences, revocation });
    expect(reads).toBe(0);

    const features = [...identityFeatures(), createAuthEmailPasswordFeature(), feature];
    validateBoot(features);
    expect(reads).toBe(0);
    runStartChecks(features);
    expect(reads).toBe(2);
  });

  test("a missing Apple key aborts the start and is named", () => {
    expect(start({ revocation: undefined })).toThrow("lacks teamId, keyId, privateKey");
    expect(start({ revocation: { ...signingKey, keyId: "" } })).toThrow("lacks keyId (");
    expect(start({ revocation: () => ({ ...signingKey, privateKey: undefined }) })).toThrow(
      "lacks privateKey",
    );
    const cutOff = `${signingKey.privateKey.slice(0, 60)}\n-----END PRIVATE KEY-----`;
    const onOneLine = signingKey.privateKey.replaceAll("\n", "\\n");
    for (const privateKey of ["no key here", cutOff, onOneLine]) {
      expect(start({ revocation: { ...signingKey, privateKey } })).toThrow("lacks privateKey (");
    }
  });

  test("starts when the app turns revocation off with a reason, or has Apple off", () => {
    expect(start({ revocation: { off: "web only, not in the App Store" } })).not.toThrow();
    expect(start({ revocation: { off: " " } })).toThrow("needs the reason");
    expect(start({ revocation: { off: "todo" } })).toThrow("needs the reason");
    expect(start({ audiences: () => [] })).not.toThrow();
  });

  test("linking without a fresh sign-in needs a real reason", () => {
    const linkOff = (off: string) =>
      start({ revocation: signingKey }, { freshSignInToLink: { off } });

    for (const off of ["", "  ", "todo", "Legacy.", "TBD: later"]) {
      expect(linkOff(off)).toThrow("freshSignInToLink.off needs the reason");
    }
    expect(linkOff("shipped apps link a guest from days-old sessions")).not.toThrow();
  });
});
