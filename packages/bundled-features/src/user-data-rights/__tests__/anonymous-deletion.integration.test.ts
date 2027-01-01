// Deleting an account without a session: the way in for a member who is locked out, and the way
// back for one whose pending deletion already blocks the login.
import { describe, expect, test } from "bun:test";
import { isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { type Account, postAnonymously } from "../../__tests__/account-stage.ts";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { USER_STATUS } from "../../user/index.ts";
import { signDeletionCancelToken, signDeletionToken } from "../deletion-token.ts";
import { UserDataRightsHandlers } from "../web/constants.ts";
import {
  aMinuteAgo,
  dataRightsSuite,
  encryptedAccounts,
  inDays,
  newTenantId,
  tokenOf,
} from "./data-rights-stage.ts";

const { requestDeletionByEmail, confirmDeletionByToken, cancelDeletionByToken } =
  UserDataRightsHandlers;
const SECRET = "test-deletion-secret-0123456789abcdef"; // gitleaks:allow fake secret of the stack
const VERIFY_URL = "https://app.example.test/delete-account/confirm";
const CANCEL_URL = "https://app.example.test/delete-account/cancel";
const APP_NAME = "Acme Hausverwaltung";
const { Active, DeletionRequested } = USER_STATUS;

const suite = dataRightsSuite({
  delivery: true,
  collectCallbacks: true,
  rights: {
    deletionTokenSecret: SECRET,
    deletionVerifyUrl: VERIFY_URL,
    deletionCancelUrl: CANCEL_URL,
    mailDefaults: { appName: APP_NAME, locale: "de" },
  },
  features: [localeDe()],
  anonymousAccess: { defaultTenantId: newTenantId() },
});
const { stack, sent, failing, deletionRequested, member, statusOf, rowOf, anonymously } = suite;

const requestByEmail = (email: string) => anonymously(requestDeletionByEmail, { email });
const confirm = (token: string) => anonymously(confirmDeletionByToken, { token });
const cancelByToken = (token: string) => anonymously(cancelDeletionByToken, { token });
const cancelInSession = (as: Account) =>
  stack.http.writeOk(UserDataRightsHandlers.cancelDeletion, {}, as);

/** The text part has the plain link; the HTML part is entity-encoded. */
function mailedToken(email: string): string {
  const mail = sent.findLast(({ to }) => to === email);
  return tokenOf(/https?:\/\/\S+#token=[^\s)\]>"]+/.exec(mail?.text ?? "")?.[0], VERIFY_URL);
}
async function requestedToken({ email }: Account): Promise<string> {
  expect((await requestByEmail(email)).status).toBe(200);
  return mailedToken(email);
}
function cancelToken(): string {
  expect(deletionRequested).toHaveLength(1);
  return tokenOf(deletionRequested[0]?.cancelUrl, CANCEL_URL);
}

/** Every refusal reads the same and tells nothing about the account. */
async function expectRefused(response: Response): Promise<void> {
  expect(response.status).toBe(422);
  const { error } = await response.json();
  expect(error.details.reason).toBe("invalid_or_expired_token");
  expect(JSON.stringify(error)).not.toContain("currentStatus");
  expect(JSON.stringify(error)).not.toContain(DeletionRequested);
}

describe("requesting a deletion by email", () => {
  test("the owner gets a link; until it is confirmed nothing changes", async () => {
    const alice = await member({ email: "alice.anon@example.com" });
    expect((await requestByEmail("Alice.Anon@Example.COM")).status).toBe(200);
    expect(sent.map(({ to }) => to)).toEqual([alice.email]);
    expect(mailedToken(alice.email)).not.toBe("");
    expect(await statusOf(alice)).toBe(Active);
  });

  test("the mail names the grace period the deletion will get, not the shortest possible one", async () => {
    const alice = await member();
    await requestByEmail(alice.email);
    expect(sent[0]?.text).toContain("mindestens 30 Tage");
  });

  test("an unknown and a not active account answer like a known one, without a mail", async () => {
    const known = await member();
    const pending = await member({ status: DeletionRequested });
    const answer = await (await requestByEmail(known.email)).json();
    expect(answer).toMatchObject({ isSuccess: true });
    expect(sent.map(({ to }) => to)).toEqual([known.email]);
    const attempts = await selectMany(stack.db, deliveryAttemptsTable, {});

    for (const email of ["ghost@example.com", pending.email]) {
      const response = await requestByEmail(email);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(answer);
    }
    expect(sent).toHaveLength(1);
    expect(await selectMany(stack.db, deliveryAttemptsTable, {})).toEqual(attempts);
  });

  test.each([
    ["the language of the request", "de-DE,de;q=0.9,en;q=0.5", "Kontolöschung bestätigen"],
    ["a request language before the app's", "en-US,en;q=0.9", "Confirm your account deletion"],
    // Accept-Language is only checked for well-formedness: a tag without mail translations must
    // not push a German app's mail into the English fallback.
    ["the app's instead of an untranslated one", "pl-PL,de;q=0.8", "Kontolöschung bestätigen"],
  ])("without a stored locale the mail uses %s", async (_case, language, subject) => {
    const { email } = await member({ locale: null });
    const request = { type: requestDeletionByEmail, payload: { email } };
    const headers = { "Accept-Language": language };
    expect((await stack.http.raw("POST", "/api/write", request, headers)).status).toBe(200);
    expect(sent.map((mail) => mail.subject)).toEqual([`${APP_NAME}: ${subject}`]);
  });
});

describe("confirming with the mailed token", () => {
  test("starts the grace period once; the second use is refused", async () => {
    const alice = await member();
    const token = await requestedToken(alice);
    const response = await confirm(token);
    expect(response.status).toBe(200);
    const { gracePeriodEnd } = await rowOf(alice);
    expect(gracePeriodEnd).not.toBeNull();
    expect(await response.json()).toMatchObject({
      isSuccess: true,
      data: { status: DeletionRequested, gracePeriodEnd },
    });

    await expectRefused(await confirm(token));
    expect(await rowOf(alice)).toMatchObject({ status: DeletionRequested, gracePeriodEnd });
  });

  // The interleaving differs per run, hence the repetitions.
  test("of two simultaneous uses exactly one wins", async () => {
    for (let round = 0; round < 20; round++) {
      const alice = await member();
      const token = await requestedToken(alice);
      const responses = await Promise.all([confirm(token), confirm(token)]);
      const [winner, loser] = responses.sort((one, other) => one.status - other.status);
      expect(winner?.status).toBe(200);
      await expectRefused(loser ?? Response.error());
      expect(await statusOf(alice)).toBe(DeletionRequested);
    }
  });

  test("a token never re-arms a cancelled deletion, not even after a newer request", async () => {
    const alice = await member();
    const token = await requestedToken(alice);
    expect((await confirm(token)).status).toBe(200);
    await cancelInSession(alice);
    expect(await statusOf(alice)).toBe(Active);
    await expectRefused(await confirm(token));
    expect(await statusOf(alice)).toBe(Active);

    const newer = await requestedToken(alice);
    expect(newer).not.toBe(token);
    await expectRefused(await confirm(token));
    expect(await statusOf(alice)).toBe(Active);
    expect((await confirm(newer)).status).toBe(200);
    expect(await statusOf(alice)).toBe(DeletionRequested);
  });

  test("garbage and a foreign signature are refused", async () => {
    const alice = await member();
    // Without an outstanding request that guard would refuse before the signature is checked.
    await requestByEmail(alice.email);
    const forged = signDeletionToken(alice.id, "forged-request-id", 60, "another-secret-entirely");
    for (const token of ["not.a.realtoken", forged.token]) {
      await expectRefused(await confirm(token));
    }
    expect(await statusOf(alice)).toBe(Active);
  });
});

describe("cancelling with the mailed token", () => {
  const requestInSession = (as: Account) =>
    stack.http.writeOk(UserDataRightsHandlers.requestDeletion, {}, as);
  const confirmByMail = async (as: Account) => {
    expect((await confirm(await requestedToken(as))).status).toBe(200);
  };

  // Ends the member's sessions, so the mailed link is their way back.
  const requestByAdmin = (as: Account) =>
    stack.http.writeOk(
      UserDataRightsHandlers.requestDeletionForUser,
      { userId: as.id },
      { ...userOfNewTenant(["Admin"]), tenantId: as.tenantId },
    );

  test.each([
    ["in the session", requestInSession],
    ["by email", confirmByMail],
    ["by an admin", requestByAdmin],
  ])("a deletion requested %s is undone once", async (_case, request) => {
    const alice = await member({ tenants: [newTenantId()] });
    await request(alice);
    expect(await statusOf(alice)).toBe(DeletionRequested);

    const response = await cancelByToken(cancelToken());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ isSuccess: true });
    expect(await rowOf(alice)).toMatchObject({ status: Active, gracePeriodEnd: null });
    await expectRefused(await cancelByToken(cancelToken()));
  });

  test.each([
    ["an admin's request ends the member's sessions", requestByAdmin, true, "sent"],
    ["it leaves them open while the mail server is down", requestByAdmin, false, "failing"],
    ["their own request leaves them open", requestInSession, false, "sent"],
  ])("%s", async (_case, request, ended, mail) => {
    if (mail === "failing") failing.add("deletionRequested");
    const alice = await member({ tenants: [newTenantId()] });
    const { sessionCreator } = createSessionCallbacks({ db: stack.db });
    await sessionCreator(alice, { ip: "127.0.0.1", userAgent: "test" });

    await request(alice);

    const sessions = await selectMany<{ revokedAt: unknown }>(stack.db, userSessionTable, {
      userId: alice.id,
    });
    expect(sessions.map(({ revokedAt }) => revokedAt !== null)).toEqual([ended]);
  });

  test("the answer names nothing but the new status", async () => {
    await requestInSession(await member());
    const { data } = await (await cancelByToken(cancelToken())).json();
    expect(data).toEqual({ status: Active });
  });

  test("a changed token, garbage and a confirm token are refused", async () => {
    const alice = await member();
    const confirmToken = await requestedToken(alice);
    await expectRefused(await cancelByToken(confirmToken));
    await requestInSession(alice);
    const token = cancelToken();
    const changed = `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`;
    for (const refused of [changed, "not-a-token", confirmToken]) {
      await expectRefused(await cancelByToken(refused));
    }
    expect(await statusOf(alice)).toBe(DeletionRequested);
  });

  // A token lives at least a minute, so both are validly signed: the account's state refuses.
  test.each([
    ["after the grace period", DeletionRequested, aMinuteAgo()],
    ["without a pending deletion", Active, inDays(1)],
  ])("a valid token is refused %s", async (_case, status, gracePeriodEnd) => {
    const alice = await member({ status, gracePeriodEnd });
    const { token } = signDeletionCancelToken(alice.id, gracePeriodEnd, SECRET);
    await expectRefused(await cancelByToken(token));
    expect(await statusOf(alice)).toBe(status);
  });
});

describe("with encrypted accounts", () => {
  encryptedAccounts();

  test("the request finds the address by its blind index and mails it in plaintext", async () => {
    const alice = await member({ email: "alice.kms-deletion@example.com" });
    const [row] = await asRawClient(stack.db).unsafe<{ email: string; email_bidx: string }>(
      "SELECT email, email_bidx FROM read_users WHERE id = $1",
      [alice.id],
    );
    expect(isPiiCiphertext(row?.email)).toBe(true);
    expect(row?.email_bidx).toStartWith("kumiko-bidx:v1:");

    await requestByEmail(alice.email);
    expect(sent.map(({ to }) => to)).toEqual([alice.email]);
    const response = await confirm(mailedToken(alice.email));
    expect(response.status).toBe(200);
    const answer = await response.text();
    expect(answer).not.toContain("kumiko-pii:");
    expect(JSON.parse(answer).data.status).toBe(DeletionRequested);
  });
});

describe("without a token secret", () => {
  const bare = dataRightsSuite({
    delivery: true,
    rights: { mailDefaults: { appName: APP_NAME } },
    anonymousAccess: { defaultTenantId: newTenantId() },
  });
  const write = (type: string, payload: object) =>
    postAnonymously(bare.stack, "/api/write", { type, payload });

  test("a request answers as usual but sends nothing, and no token confirms", async () => {
    const alice = await bare.member();
    const requested = await write(requestDeletionByEmail, { email: alice.email });
    expect(requested.status).toBe(200);
    expect(await requested.json()).toMatchObject({ isSuccess: true });
    expect(bare.sent).toHaveLength(0);

    const { token } = signDeletionToken(alice.id, "request-id", 60, SECRET);
    expect((await write(confirmDeletionByToken, { token })).status).toBe(422);
    expect(await bare.statusOf(alice)).toBe(Active);
  });
});
