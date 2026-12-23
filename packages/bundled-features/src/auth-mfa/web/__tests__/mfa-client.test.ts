import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { LoginFailure } from "../../../auth-foundation/web/login-failure.ts";
import { confirmMfaSetupPreauth, startMfaSetupPreauth, verifyMfaChallenge } from "../mfa-client.ts";

const originalFetch = globalThis.fetch;

function stubFetch(response: () => Response) {
  const fetchMock = mock(async () => response());
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

beforeEach(() => {
  stubFetch(() => new Response(null, { status: 200 }));
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function json(body: unknown): () => Response {
  return () => new Response(JSON.stringify(body), { status: 200 });
}
const tooMany = () => new Response(null, { status: 429 });
const failed = (error: unknown) => json({ isSuccess: false, error });

const verify = (code = "000000") => verifyMfaChallenge("challenge-1", code);
const start = () => startMfaSetupPreauth("preauth-1", "user@example.com");
const confirm = (code = "000000") => confirmMfaSetupPreauth("setup-1", code);

const enrolment = {
  setupToken: "setup-1",
  otpauthUri: "otpauth://totp/App:user@example.com?secret=ABCD&issuer=App",
  recoveryCodes: ["r1", "r2"],
};

async function expectPost(call: () => Promise<unknown>, url: string, body: object) {
  const fetchMock = stubFetch(json({ isSuccess: true }));
  await call();
  expect(fetchMock).toHaveBeenCalledWith(
    url,
    expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      body: JSON.stringify(body),
    }),
  );
}

type FailureRow = [string, () => Response, LoginFailure];

describe("verifyMfaChallenge", () => {
  test("posts challengeToken + code to /api/auth/mfa/verify", async () => {
    await expectPost(() => verify("123456"), "/api/auth/mfa/verify", {
      challengeToken: "challenge-1",
      code: "123456",
    });
  });

  test("success → kind:success with token+user", async () => {
    const data = { token: "test-token", user: { id: "u1", tenantId: "t1", roles: ["Admin"] } };
    stubFetch(json({ isSuccess: true, ...data }));
    expect(await verify("123456")).toEqual({ kind: "success", data });
  });

  test.each<FailureRow>([
    ["HTTP 429 (without body parsing)", tooMany, { reason: "rate_limited" }],
    ["error as string", failed("invalid_totp_code"), { reason: "invalid_totp_code" }],
    [
      "details.reason wins, message + retryAfterSeconds preserved",
      failed({
        code: "mfa_verify_failed",
        message: "too many attempts",
        details: { reason: "too_many_attempts", retryAfterSeconds: 60 },
      }),
      { reason: "too_many_attempts", message: "too many attempts", retryAfterSeconds: 60 },
    ],
    [
      "without details.reason → error.code",
      failed({ code: "invalid_challenge_token" }),
      { reason: "invalid_challenge_token" },
    ],
    ["no error field, no isSuccess → default", json({}), { reason: "mfa_verify_failed" }],
    ["broken JSON → default", () => new Response("not json"), { reason: "mfa_verify_failed" }],
  ])("failure: %s", async (_name, response, error) => {
    stubFetch(response);
    expect(await verify()).toEqual({ kind: "failure", error });
  });
});

describe("startMfaSetupPreauth", () => {
  test("posts preauthSetupToken + accountLabel to preauth-enable-start", async () => {
    await expectPost(start, "/api/auth/mfa/preauth-enable-start", {
      preauthSetupToken: "preauth-1",
      accountLabel: "user@example.com",
    });
  });

  test("success → kind:success with setupToken/otpauthUri/recoveryCodes", async () => {
    stubFetch(json({ isSuccess: true, ...enrolment }));
    expect(await start()).toEqual({ kind: "success", data: enrolment });
  });

  test.each<FailureRow>([
    ["HTTP 429", tooMany, { reason: "rate_limited" }],
    ["error as string", failed("invalid_challenge_token"), { reason: "invalid_challenge_token" }],
    [
      "without details.reason → error.code",
      failed({ code: "mfa_already_enabled" }),
      { reason: "mfa_already_enabled" },
    ],
  ])("failure: %s", async (_name, response, error) => {
    stubFetch(response);
    expect(await start()).toEqual({ kind: "failure", error });
  });
});

describe("confirmMfaSetupPreauth", () => {
  test("posts setupToken + code to /api/auth/mfa/preauth-confirm", async () => {
    await expectPost(() => confirm("123456"), "/api/auth/mfa/preauth-confirm", {
      setupToken: "setup-1",
      code: "123456",
    });
  });

  test("success → kind:success with token+user", async () => {
    const data = { token: "test-token", user: { id: "u1", tenantId: "t1", roles: ["User"] } };
    stubFetch(json({ isSuccess: true, ...data }));
    expect(await confirm("123456")).toEqual({ kind: "success", data });
  });

  test.each<FailureRow>([
    ["HTTP 429", tooMany, { reason: "rate_limited" }],
    [
      "details.reason + retryAfterSeconds preserved",
      failed({
        code: "mfa_setup_confirm_failed",
        details: { reason: "too_many_attempts", retryAfterSeconds: 30 },
      }),
      { reason: "too_many_attempts", retryAfterSeconds: 30 },
    ],
  ])("failure: %s", async (_name, response, error) => {
    stubFetch(response);
    expect(await confirm()).toEqual({ kind: "failure", error });
  });
});
