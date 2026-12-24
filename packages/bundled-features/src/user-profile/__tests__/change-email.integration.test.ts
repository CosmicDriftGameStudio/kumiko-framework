// user-profile change-email: recent sign-in, free address, and the account moves only once the link
// mailed to the new address is opened. Plus a QN pin for the user-data-rights constants (the
// ProfileScreen's danger zone dispatches exactly these strings).

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  outcomeOf,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type Account,
  type AccountOptions,
  PASSWORD,
  postAnonymously,
  storedAccount,
} from "../../__tests__/account-stage.ts";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import {
  AuthErrors,
  AuthHandlers,
  LOGIN_LINK_SESSION_EXCHANGE_METHOD,
} from "../../auth-email-password/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import {
  consumePendingEmailChange,
  markCredentialsChangedAndSettle,
  restoreConsumedEmailChange,
  storePendingEmailChange,
} from "../../shared/index.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { UserErrors, UserQueries } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createUserDataRightsDefaultsFeature } from "../../user-data-rights-defaults/index.ts";
import { createUserProfileFeature } from "../feature.ts";
import {
  UserDataRightsHandlers,
  UserProfileErrors,
  UserProfileHandlers,
  UserProfileQueries,
} from "../web/constants.ts";

const mails = createInMemoryTransport();

function profileStack(options?: Parameters<typeof createUserProfileFeature>[0]) {
  return setupTestStackForSuite(() => ({
    now: new Date().toISOString(),
    features: [
      ...identityFeatures(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: mails,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthEmailPasswordFeature({
        emailChange: { appUrl: "https://app.example.com/verify-email" },
        loginLink: { appUrl: "https://app.example.com/login/link" },
      }),
      ...userDataRightsFeatures(),
      createFilesFeature(),
      createUserDataRightsDefaultsFeature(),
      createUserProfileFeature(options),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.noMembership]: 403,
        [AuthErrors.invalidLoginLink]: 422,
      },
      loginLink: { requestHandler: AuthHandlers.requestLoginLink },
      sessionExchangeHandlers: {
        [LOGIN_LINK_SESSION_EXCHANGE_METHOD]: AuthHandlers.loginWithLink,
      },
    },
  }));
}

const stack = profileStack();
beforeAll(() => seedAuthMailTemplates(stack));
beforeEach(() => {
  mails.sent.length = 0;
});
afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

const nowInSeconds = (): number => Math.floor(Date.now() / 1000);
const justSignedIn = <T extends object>(user: T) => ({ ...user, signedInAt: nowInSeconds() });

/** Signed in just now, with an address nobody has confirmed yet. */
const newMember = async (options: AccountOptions = {}) =>
  justSignedIn(await storedAccount(stack, { emailVerified: false, ...options }));

const storedUser = (id: string) =>
  fetchOne<{ email: string; emailVerified: boolean | null }>(stack.db, userTable, { id });
const storedAddress = async ({ id }: { id: string }) => (await storedUser(id))?.email;

const mailsTo = (address: string) => mails.sent.filter((mail) => mail.to === address);
function tokenMailedTo(address: string): string {
  const token = /[?&]token=([\w.-]+)/.exec(mailsTo(address).at(-1)?.text ?? "")?.[1];
  if (!token) throw new Error(`no link mailed to ${address}`);
  return token;
}

type SignedIn = Pick<Account, "id" | "tenantId" | "roles"> & { readonly signedInAt?: number };

const changeOutcome = async (user: SignedIn, newEmail: string) =>
  outcomeOf(await stack.http.write(UserProfileHandlers.changeEmail, { newEmail }, user));

/** The token of the link mailed to `newEmail`. */
async function requestChange(user: SignedIn, newEmail: string): Promise<string> {
  expect(await changeOutcome(user, newEmail)).toBe("200");
  return tokenMailedTo(newEmail.toLowerCase());
}

async function memberWithRequest() {
  const member = await newMember();
  const newEmail = `new-${member.email}`;
  return { member, newEmail, token: await requestChange(member, newEmail) };
}
type PendingChange = Awaited<ReturnType<typeof memberWithRequest>>;

const openLink = async (token: string, user: SignedIn) =>
  outcomeOf(await stack.http.write(AuthHandlers.confirmEmailChange, { token }, user));

const REFUSED_LINK = `422 ${AuthErrors.invalidVerificationToken}`;

const signIn = async (email: string) =>
  outcomeOf(await postAnonymously(stack, "/api/auth/login", { email, password: PASSWORD }));
const WRONG_CREDENTIALS = `401 ${AuthErrors.invalidCredentials}`;

const requestLoginLink = async (email: string) =>
  outcomeOf(await postAnonymously(stack, "/api/auth/request-login-link", { email }));
const signInWithLink = async (token: string) =>
  outcomeOf(
    await postAnonymously(stack, "/api/auth/session-exchange", {
      method: LOGIN_LINK_SESSION_EXCHANGE_METHOD,
      payload: { token },
    }),
  );

describe("change-email moves the account only after the link is opened", () => {
  test("until the click the old address signs in, afterwards only the new one", async () => {
    const member = await newMember();
    const { email } = member;
    const newEmail = `new-${email}`;
    const token = await requestChange(member, newEmail.replace("new-", "New-"));

    expect(mailsTo(email)).toHaveLength(0);
    expect(await storedAddress(member)).toBe(email);
    expect(await signIn(email)).toBe("200");
    expect(await signIn(newEmail)).toBe(WRONG_CREDENTIALS);

    expect(await openLink(token, member)).toBe("200");

    expect(await storedUser(member.id)).toMatchObject({ email: newEmail, emailVerified: true });
    expect(await signIn(email)).toBe(WRONG_CREDENTIALS);
    expect(await signIn(newEmail)).toBe("200");

    const [notice, ...furtherMails] = mailsTo(email);
    expect(furtherMails).toHaveLength(0);
    expect(notice?.subject).toBe("Your email address was changed");
    expect(notice?.html).not.toContain(newEmail);
    expect(notice?.html).not.toContain("token=");
  });

  test("a mistyped address gives its owner no way in and leaves the password alone", async () => {
    const member = await newMember();
    const before = await storedUser(member.id);
    const newEmail = `stranger-${member.email}`;
    await requestChange(member, newEmail);
    mails.sent.length = 0;

    expect(await requestLoginLink(newEmail)).toBe("200");

    expect(mails.sent).toHaveLength(0);
    expect(await storedUser(member.id)).toEqual(before);
    expect(await signIn(member.email)).toBe("200");
  });

  test("the confirmation link is no sign-in link", async () => {
    const { token } = await memberWithRequest();
    expect(await signInWithLink(token)).toBe(`422 ${AuthErrors.invalidLoginLink}`);
  });

  // Else somebody points their own account at a stranger's address, the stranger confirms it and
  // later signs in to an account whose password the other one still knows.
  test("the owner of the new mailbox cannot confirm it for somebody else's account", async () => {
    const { member: attacker, token } = await memberWithRequest();
    const stranger = await newMember();

    const type = AuthHandlers.confirmEmailChange;
    const signedOut = await stack.http.raw("POST", "/api/write", { type, payload: { token } });
    expect(signedOut.status).toBe(401);
    expect(await openLink(token, stranger)).toBe(REFUSED_LINK);
    expect(await storedAddress(attacker)).toBe(attacker.email);
    expect(await storedAddress(stranger)).toBe(stranger.email);

    expect(await openLink(token, attacker)).toBe("200");
  });

  test("a sign-in link mailed to the old address dies with the change", async () => {
    const member = await newMember();
    await requestLoginLink(member.email);
    const oldLink = tokenMailedTo(member.email);
    await openLink(await requestChange(member, `new-${member.email}`), member);

    expect(await signInWithLink(oldLink)).toBe(`422 ${AuthErrors.invalidLoginLink}`);
  });

  test("works with encrypted addresses", async () => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    const { member, newEmail, token } = await memberWithRequest();
    expect(await storedAddress(member)).not.toContain(member.email);

    expect(await openLink(token, member)).toBe("200");

    expect(await signIn(member.email)).toBe(WRONG_CREDENTIALS);
    expect(await signIn(newEmail)).toBe("200");
  });
});

describe("a confirmation link that must not work", () => {
  test.each<[string, (change: PendingChange) => Promise<unknown>]>([
    [
      "used before",
      async ({ token, member, newEmail }) => {
        expect(await openLink(token, member)).toBe("200");
        expect(await storedAddress(member)).toBe(newEmail);
      },
    ],
    ["expired", async () => stack.clock?.advance({ hours: 25 })],
    [
      "the address was taken by somebody else in the meantime",
      ({ newEmail }) => storedAccount(stack, { email: newEmail }),
    ],
    [
      "the password was changed in the meantime",
      ({ member }) =>
        stack.http.writeOk(
          AuthHandlers.changePassword,
          { oldPassword: PASSWORD, newPassword: "another-secret-2" },
          member,
        ),
    ],
    [
      "the address was changed another way in the meantime",
      ({ member }) =>
        updateUserViaEventStore(stack.db, member.id, { email: `admin-set-${member.email}` }),
    ],
    [
      "the account waits for its deletion",
      ({ member }) => stack.http.writeOk(UserDataRightsHandlers.requestDeletion, {}, member),
    ],
  ])("%s: opening it changes nothing", async (_label, meanwhile) => {
    const change = await memberWithRequest();
    await meanwhile(change);
    const before = await storedUser(change.member.id);

    expect(await openLink(change.token, justSignedIn(change.member))).toBe(REFUSED_LINK);
    expect(await storedUser(change.member.id)).toEqual(before);
  });

  test("replaced by a newer request, which still works", async () => {
    const { member, token } = await memberWithRequest();
    const right = `right-${member.email}`;
    const newerToken = await requestChange(member, right);

    expect(await openLink(token, member)).toBe(REFUSED_LINK);
    expect(await storedAddress(member)).toBe(member.email);
    expect(await openLink(newerToken, member)).toBe("200");
    expect(await storedAddress(member)).toBe(right);
  });

  test("a guessed secret neither works nor voids the real link", async () => {
    const { member, token } = await memberWithRequest();
    expect(await openLink("email-change.wrong", member)).toBe(REFUSED_LINK);
    expect(await storedAddress(member)).toBe(member.email);
    expect(await openLink(token, member)).toBe("200");
  });
});

describe("a consumed confirmation link that is given back", () => {
  async function consumedLink() {
    const redis = stack.redis.redis;
    const userId = crypto.randomUUID();
    const request = () => {
      const expiresAtMs = Date.now() + 60_000;
      const change = { newEmail: "new@example.com", currentAddressDigest: "digest", expiresAtMs };
      return storePendingEmailChange(redis, { userId, ...change }, 60);
    };
    const consume = (token: string) => consumePendingEmailChange(redis, userId, token, Date.now());

    const token = await request();
    const consumedAtMs = Date.now();
    const consumed = await consume(token);
    if (!consumed) throw new Error("link was not consumable");
    expect(await consume(token)).toBeNull();
    return {
      userId,
      change: consumed.change,
      request,
      consume,
      consumeAgain: () => consume(token),
      giveBack: (nowMs = Date.now()) =>
        restoreConsumedEmailChange(redis, consumed, consumedAtMs, nowMs),
    };
  }

  test("works on the next click", async () => {
    const link = await consumedLink();
    await link.giveBack();
    expect((await link.consumeAgain())?.change).toEqual(link.change);
  });

  test("does not replace a newer request", async () => {
    const link = await consumedLink();
    const newerToken = await link.request();
    await link.giveBack();
    expect(await link.consumeAgain()).toBeNull();
    expect(await link.consume(newerToken)).not.toBeNull();
  });

  test("stays dead when the credentials changed meanwhile", async () => {
    const link = await consumedLink();
    await markCredentialsChangedAndSettle(stack.redis.redis, link.userId);
    await link.giveBack();
    expect(await link.consumeAgain()).toBeNull();
  });

  test("is gone once expired", async () => {
    const link = await consumedLink();
    await link.giveBack(link.change.expiresAtMs + 1);
    expect(await link.consumeAgain()).toBeNull();
  });
});

describe("change-email access", () => {
  test("a user without a password can change their own email", async () => {
    const email = "passkey@example.com";
    const { id } = await seedUser(stack.db, { email, displayName: "passkey" });
    const user = justSignedIn(createTestUser({ id, roles: ["User"] }));
    await seedTenantMembership(stack.db, { userId: id, tenantId: user.tenantId, roles: ["User"] });

    const token = await requestChange(user, "pk-new@example.com");
    expect(await openLink(token, user)).toBe("200");
    expect(await storedAddress(user)).toBe("pk-new@example.com");
  });

  test("a tenant member whose only role is TenantAdmin can change their own email", async () => {
    const admin = await newMember({ roles: ["TenantAdmin"] });
    await requestChange(admin, `new-${admin.email}`);
    expect(mailsTo(`new-${admin.email}`)).toHaveLength(1);
  });

  test("no session may have the link mailed for an account directly", async () => {
    const member = await newMember();
    const payload = { userId: member.id, newEmail: `new-${member.email}` };
    const response = await stack.http.write(AuthHandlers.requestEmailChange, payload, member);
    expect(await outcomeOf(response)).toBe("403 access_denied");
    expect(mails.sent).toHaveLength(0);
  });
});

describe("change-email guards", () => {
  const FREE = "free@example.com";
  const TAKEN = "taken@example.com";
  beforeAll(() => storedAccount(stack, { email: TAKEN }));

  test.each([
    ["a sign-in older than five minutes", 301, FREE, "fresh_sign_in_required"],
    [
      "a stale sign-in, which learns nothing about taken addresses",
      undefined,
      TAKEN,
      "fresh_sign_in_required",
    ],
    ["a taken address", 0, TAKEN, UserErrors.emailAlreadyExists],
  ])("%s is refused, email unchanged", async (_label, signedInAgo, newEmail, reason) => {
    const member = await newMember();
    const signedInAt = signedInAgo === undefined ? undefined : nowInSeconds() - signedInAgo;

    expect(await changeOutcome({ ...member, signedInAt }, newEmail)).toBe(`422 ${reason}`);
    expect(await storedAddress(member)).toBe(member.email);
    expect(mails.sent).toHaveLength(0);
  });

  test("the unchanged address in other letters is refused", async () => {
    const member = await newMember();
    const outcome = await changeOutcome(member, member.email.replace("member", "Member"));
    expect(outcome).toBe(`422 ${UserProfileErrors.emailUnchanged}`);
  });
});

describe("names the ProfileScreen pins locally", () => {
  test("UserProfileQueries.me equals UserQueries.me", () => {
    // The screen must not import the user feature's runtime barrel (runtime isolation).
    expect(UserProfileQueries.me).toBe(UserQueries.me);
  });

  test("request-deletion and cancel-deletion can be dispatched under the pinned names", async () => {
    const member = await newMember();
    const statusAfter = async (type: string) =>
      (await stack.http.writeOk<{ status: string }>(type, {}, member)).status;
    expect(await statusAfter(UserDataRightsHandlers.requestDeletion)).toBe("deletionRequested");
    expect(await statusAfter(UserDataRightsHandlers.cancelDeletion)).toBe("active");
  });
});

describe("with allowEmailChange: false", () => {
  const closedStack = profileStack({ allowEmailChange: false });

  test("change-email is not a registered handler: the write is rejected", async () => {
    const type = UserProfileHandlers.changeEmail;
    const user = justSignedIn(createTestUser({ roles: ["User"] }));
    const response = await closedStack.http.write(type, { newEmail: "other@example.com" }, user);
    expect(await outcomeOf(response)).toBe("404 handler_not_found");
    expect(closedStack.registry.getWriteHandler(type)).toBeUndefined();
  });
});
