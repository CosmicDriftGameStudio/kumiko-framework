// user-profile change-email: recent sign-in, free address, and the account moves only once the link
// mailed to the new address is opened. Plus a QN pin for the user-data-rights constants (the
// ProfileScreen's danger zone dispatches exactly these strings).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  expectErrorIncludes,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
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
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
  tenantComplianceProfileTable,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDataRetentionFeature } from "../../data-retention/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { notificationPreferencesTable } from "../../delivery/tables.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import {
  consumePendingEmailChange,
  hashPassword,
  markCredentialsChangedAndSettle,
  restoreConsumedEmailChange,
  storePendingEmailChange,
} from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserErrors, UserHandlers, UserQueries } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { createUserDataRightsFeature } from "../../user-data-rights/index.ts";
import { createUserDataRightsDefaultsFeature } from "../../user-data-rights-defaults/index.ts";
import { createUserProfileFeature } from "../feature.ts";
import {
  UserDataRightsHandlers,
  UserProfileErrors,
  UserProfileHandlers,
  UserProfileQueries,
} from "../web/constants.ts";

const emailTransport = createInMemoryTransport();
const PASSWORD = "correct-horse-1";
let stack: TestStack;

const systemAdmin = TestUsers.systemAdmin;
const TENANT: TenantId = "00000000-0000-4000-8000-000000000001" as TenantId; // @cast-boundary test-fixture

beforeAll(async () => {
  stack = await setupTestStack({
    now: new Date().toISOString(),
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async () => "unused@test.local",
      }),
      createAuthEmailPasswordFeature({
        emailChange: { appUrl: "https://app.example.com/verify-email" },
        loginLink: { appUrl: "https://app.example.com/login/link" },
      }),
      createDataRetentionFeature(),
      createComplianceProfilesFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createFilesFeature(),
      createUserDataRightsFeature(),
      createUserDataRightsDefaultsFeature(),
      createUserProfileFeature(),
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
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
  });
  await seedAuthMailTemplates(stack);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    tenantComplianceProfileTable,
    eventsTable,
  ]);
  await stack.redis.flushNamespace();
  emailTransport.sent.length = 0;
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

async function seedLoginUser(opts: {
  email: string;
  password: string;
}): Promise<{ id: string; tenantId: TenantId }> {
  const hash = await hashPassword(opts.password);
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      email: opts.email,
      passwordHash: hash,
      displayName: opts.email.split("@")[0] ?? "user",
    },
    systemAdmin,
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT,
    roles: ["User"],
  });
  return { id: created.id, tenantId: TENANT };
}

const nowInSeconds = (): number => Math.floor(Date.now() / 1000);

function signedInNow(
  seed: { id: string; tenantId: TenantId },
  roles: readonly string[] = ["User"],
): SessionUser {
  return {
    ...createTestUser({ id: seed.id, tenantId: seed.tenantId, roles }),
    signedInAt: nowInSeconds(),
  };
}

async function storedUser(id: string) {
  return (await fetchOne(stack.db, userTable, { id })) as {
    email: string;
    emailVerified: boolean | null;
    passwordHash: string | null;
  } | null; // @cast-boundary test-fixture
}

function mailsTo(address: string) {
  return emailTransport.sent.filter((mail) => mail.to === address);
}

function tokenMailedTo(address: string): string {
  const token = /[?&]token=([\w.-]+)/.exec(mailsTo(address).at(-1)?.text ?? "")?.[1];
  if (!token) throw new Error(`no link mailed to ${address}`);
  return token;
}

async function requestChange(signedIn: SessionUser, newEmail: string): Promise<void> {
  await stack.http.writeOk(UserProfileHandlers.changeEmail, { newEmail }, signedIn);
}

async function openLink(token: string, signedIn: { id: string; tenantId: TenantId }) {
  const type = AuthHandlers.confirmEmailChange;
  return (await stack.http.write(type, { token }, signedInNow(signedIn))).status;
}

async function loginStatus(email: string, password: string): Promise<number> {
  return (await stack.http.raw("POST", "/api/auth/login", { email, password })).status;
}

describe("change-email moves the account only after the link is opened", () => {
  test("until the click the old address signs in, afterwards only the new one", async () => {
    const seed = await seedLoginUser({ email: "old@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed), "New@Example.com");

    expect(mailsTo("old@example.com")).toHaveLength(0);
    expect((await storedUser(seed.id))?.email).toBe("old@example.com");
    expect(await loginStatus("old@example.com", PASSWORD)).toBe(200);
    expect(await loginStatus("new@example.com", PASSWORD)).toBe(401);

    expect(await openLink(tokenMailedTo("new@example.com"), seed)).toBe(200);

    expect(await storedUser(seed.id)).toMatchObject({
      email: "new@example.com",
      emailVerified: true,
    });
    expect(await loginStatus("old@example.com", PASSWORD)).toBe(401);
    expect(await loginStatus("new@example.com", PASSWORD)).toBe(200);

    const [notice, ...furtherMails] = mailsTo("old@example.com");
    expect(furtherMails).toHaveLength(0);
    expect(notice?.subject).toBe("Your email address was changed");
    expect(notice?.html).not.toContain("new@example.com");
    expect(notice?.html).not.toContain("token=");
  });

  test("a mistyped address gives its owner no way in and leaves the password alone", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    const before = await storedUser(seed.id);
    await requestChange(signedInNow(seed), "stranger@example.com");
    emailTransport.sent.length = 0;

    const link = await stack.http.raw("POST", "/api/auth/request-login-link", {
      email: "stranger@example.com",
    });
    expect(link.status).toBe(200);

    expect(emailTransport.sent).toHaveLength(0);
    expect(await storedUser(seed.id)).toEqual(before);
    expect(await loginStatus("me@example.com", PASSWORD)).toBe(200);
  });

  test("the confirmation link is no sign-in link", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed), "stranger@example.com");

    const res = await stack.http.raw("POST", "/api/auth/session-exchange", {
      method: LOGIN_LINK_SESSION_EXCHANGE_METHOD,
      payload: { token: tokenMailedTo("stranger@example.com") },
    });
    expect(res.status).toBe(422);
  });

  // Else somebody points their own account at a stranger's address, the stranger confirms it and
  // later signs in to an account whose password the other one still knows.
  test("the owner of the new mailbox cannot confirm it for somebody else's account", async () => {
    const attacker = await seedLoginUser({ email: "attacker@example.com", password: PASSWORD });
    const stranger = await seedLoginUser({ email: "stranger@example.com", password: PASSWORD });
    await requestChange(signedInNow(attacker), "victim@example.com");
    const token = tokenMailedTo("victim@example.com");

    const signedOut = await stack.http.raw("POST", "/api/write", {
      type: AuthHandlers.confirmEmailChange,
      payload: { token },
    });
    expect(signedOut.status).toBe(401);
    expect(await openLink(token, stranger)).toBe(422);
    expect((await storedUser(attacker.id))?.email).toBe("attacker@example.com");
    expect((await storedUser(stranger.id))?.email).toBe("stranger@example.com");

    expect(await openLink(token, attacker)).toBe(200);
  });

  test("a sign-in link mailed to the old address dies with the change", async () => {
    const seed = await seedLoginUser({ email: "old@example.com", password: PASSWORD });
    await stack.http.raw("POST", "/api/auth/request-login-link", { email: "old@example.com" });
    const oldLink = tokenMailedTo("old@example.com");
    await requestChange(signedInNow(seed), "new@example.com");
    await openLink(tokenMailedTo("new@example.com"), seed);

    const res = await stack.http.raw("POST", "/api/auth/session-exchange", {
      method: LOGIN_LINK_SESSION_EXCHANGE_METHOD,
      payload: { token: oldLink },
    });
    expect(res.status).toBe(422);
  });

  test("works with encrypted addresses", async () => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    const seed = await seedLoginUser({ email: "old@example.com", password: PASSWORD });
    expect((await storedUser(seed.id))?.email).not.toBe("old@example.com");

    await requestChange(signedInNow(seed), "new@example.com");
    expect(await openLink(tokenMailedTo("new@example.com"), seed)).toBe(200);

    expect(await loginStatus("old@example.com", PASSWORD)).toBe(401);
    expect(await loginStatus("new@example.com", PASSWORD)).toBe(200);
  });
});

describe("a confirmation link that must not work", () => {
  async function expectRefused(
    seed: { id: string; tenantId: TenantId },
    token: string,
    address = "me@example.com",
  ) {
    expect(await openLink(token, seed)).toBe(422);
    expect((await storedUser(seed.id))?.email).toBe(address);
  }

  test("used twice: the second click changes nothing", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed), "new@example.com");
    const token = tokenMailedTo("new@example.com");
    expect(await openLink(token, seed)).toBe(200);
    await expectRefused(seed, token, "new@example.com");
  });

  test("replaced by a newer request", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed), "typo@example.com");
    await requestChange(signedInNow(seed), "right@example.com");
    await expectRefused(seed, tokenMailedTo("typo@example.com"));
    expect(await openLink(tokenMailedTo("right@example.com"), seed)).toBe(200);
    expect((await storedUser(seed.id))?.email).toBe("right@example.com");
  });

  test("a guessed secret neither works nor voids the real link", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed), "new@example.com");
    await expectRefused(seed, "email-change.wrong");
    expect(await openLink(tokenMailedTo("new@example.com"), seed)).toBe(200);
  });

  test("expired", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed), "new@example.com");
    if (!stack.clock) throw new Error("test stack has no manual clock");
    stack.clock.advance({ hours: 25 });
    await expectRefused(seed, tokenMailedTo("new@example.com"));
  });

  test("the address was taken by somebody else in the meantime", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed), "new@example.com");
    await seedLoginUser({ email: "new@example.com", password: PASSWORD });
    await expectRefused(seed, tokenMailedTo("new@example.com"));
  });

  test("the password was changed in the meantime", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    const signedIn = signedInNow(seed);
    await requestChange(signedIn, "thief@example.com");
    await stack.http.writeOk(
      AuthHandlers.changePassword,
      { oldPassword: PASSWORD, newPassword: "another-secret-2" },
      signedIn,
    );
    await expectRefused(seed, tokenMailedTo("thief@example.com"));
  });

  test("the address was changed another way in the meantime", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed), "new@example.com");
    await updateUserViaEventStore(stack.db, seed.id, { email: "admin-set@example.com" });
    await expectRefused(seed, tokenMailedTo("new@example.com"), "admin-set@example.com");
  });

  test("the account waits for its deletion", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    const signedIn = signedInNow(seed);
    await requestChange(signedIn, "new@example.com");
    await stack.http.writeOk(UserDataRightsHandlers.requestDeletion, {}, signedIn);
    await expectRefused(seed, tokenMailedTo("new@example.com"));
  });
});

describe("a consumed confirmation link that is given back", () => {
  const userId = "00000000-0000-4000-8000-0000000000c1";
  const change = (expiresAtMs: number) => ({
    userId,
    newEmail: "new@example.com",
    currentAddressDigest: "digest",
    expiresAtMs,
  });

  test("works on the next click", async () => {
    const redis = stack.redis.redis;
    const token = await storePendingEmailChange(redis, change(Date.now() + 60_000), 60);
    const consumedAtMs = Date.now();
    const consumed = await consumePendingEmailChange(redis, userId, token, Date.now());
    if (!consumed) throw new Error("link was not consumable");
    expect(await consumePendingEmailChange(redis, userId, token, Date.now())).toBeNull();

    await restoreConsumedEmailChange(redis, consumed, consumedAtMs, Date.now());

    expect((await consumePendingEmailChange(redis, userId, token, Date.now()))?.change).toEqual(
      consumed.change,
    );
  });

  test("does not replace a newer request", async () => {
    const redis = stack.redis.redis;
    const oldToken = await storePendingEmailChange(redis, change(Date.now() + 60_000), 60);
    const consumedAtMs = Date.now();
    const consumed = await consumePendingEmailChange(redis, userId, oldToken, Date.now());
    if (!consumed) throw new Error("link was not consumable");
    const newerToken = await storePendingEmailChange(redis, change(Date.now() + 60_000), 60);

    await restoreConsumedEmailChange(redis, consumed, consumedAtMs, Date.now());

    expect(await consumePendingEmailChange(redis, userId, oldToken, Date.now())).toBeNull();
    expect(await consumePendingEmailChange(redis, userId, newerToken, Date.now())).not.toBeNull();
  });

  test("stays dead when the credentials changed meanwhile", async () => {
    const redis = stack.redis.redis;
    const token = await storePendingEmailChange(redis, change(Date.now() + 60_000), 60);
    const consumedAtMs = Date.now();
    const consumed = await consumePendingEmailChange(redis, userId, token, Date.now());
    if (!consumed) throw new Error("link was not consumable");
    await markCredentialsChangedAndSettle(redis, userId);

    await restoreConsumedEmailChange(redis, consumed, consumedAtMs, Date.now());

    expect(await consumePendingEmailChange(redis, userId, token, Date.now())).toBeNull();
  });

  test("is gone once expired", async () => {
    const redis = stack.redis.redis;
    const token = await storePendingEmailChange(redis, change(Date.now() + 60_000), 60);
    const consumed = await consumePendingEmailChange(redis, userId, token, Date.now());
    if (!consumed) throw new Error("link was not consumable");

    await restoreConsumedEmailChange(redis, consumed, Date.now(), consumed.change.expiresAtMs + 1);

    expect(await consumePendingEmailChange(redis, userId, token, Date.now())).toBeNull();
  });
});

describe("change-email access", () => {
  test("a user without a password can change their own email", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      UserHandlers.create,
      { email: "passkey@example.com", displayName: "passkey" },
      systemAdmin,
    );
    await seedTenantMembership(stack.db, { userId: created.id, tenantId: TENANT, roles: ["User"] });

    const seed = { id: created.id, tenantId: TENANT };
    await requestChange(signedInNow(seed), "pk-new@example.com");
    expect(await openLink(tokenMailedTo("pk-new@example.com"), seed)).toBe(200);
    expect((await storedUser(created.id))?.email).toBe("pk-new@example.com");
  });

  test("a tenant member whose only role is TenantAdmin can change their own email", async () => {
    const seed = await seedLoginUser({ email: "tadmin@example.com", password: PASSWORD });
    await requestChange(signedInNow(seed, ["TenantAdmin"]), "tadmin-new@example.com");
    expect(mailsTo("tadmin-new@example.com")).toHaveLength(1);
  });

  test("no session may have the link mailed for an account directly", async () => {
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    const error = await stack.http.writeErr(
      AuthHandlers.requestEmailChange,
      { userId: seed.id, newEmail: "new@example.com" },
      signedInNow(seed),
    );
    expect(error.httpStatus).toBe(403);
    expect(emailTransport.sent).toHaveLength(0);
  });
});

describe("change-email guards", () => {
  test("a sign-in older than five minutes is refused, email unchanged", async () => {
    const seed = await seedLoginUser({ email: "guard@example.com", password: PASSWORD });

    const error = await stack.http.writeErr(
      UserProfileHandlers.changeEmail,
      { newEmail: "other@example.com" },
      { ...signedInNow(seed), signedInAt: nowInSeconds() - 301 },
    );
    expectErrorIncludes(error, "fresh_sign_in_required");

    const row = (await fetchOne(stack.db, userTable, { id: seed.id })) as {
      email: string;
    } | null;
    expect(row?.email).toBe("guard@example.com");
  });

  test("a stale sign-in learns nothing about taken addresses", async () => {
    await seedLoginUser({ email: "taken@example.com", password: PASSWORD });
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });

    const error = await stack.http.writeErr(
      UserProfileHandlers.changeEmail,
      { newEmail: "taken@example.com" },
      { ...signedInNow(seed), signedInAt: undefined },
    );
    expectErrorIncludes(error, "fresh_sign_in_required");
  });

  test("Email bereits vergeben → email_already_exists", async () => {
    await seedLoginUser({ email: "taken@example.com", password: PASSWORD });
    const seed = await seedLoginUser({ email: "me@example.com", password: PASSWORD });
    const signedIn = signedInNow(seed);

    const error = await stack.http.writeErr(
      UserProfileHandlers.changeEmail,
      { newEmail: "taken@example.com" },
      signedIn,
    );
    expectErrorIncludes(error, UserErrors.emailAlreadyExists);
  });

  test("gleiche Email → email_unchanged", async () => {
    const seed = await seedLoginUser({ email: "same@example.com", password: PASSWORD });
    const signedIn = signedInNow(seed);

    const error = await stack.http.writeErr(
      UserProfileHandlers.changeEmail,
      { newEmail: "Same@example.com" },
      signedIn,
    );
    expectErrorIncludes(error, UserProfileErrors.emailUnchanged);
  });
});

describe("QN-Drift-Pins (client-Konstanten vs. Feature-Originale)", () => {
  test("UserProfileQueries.me spiegelt UserQueries.me", () => {
    // The ProfileScreen must not import the user feature's runtime barrel
    // (runtime isolation) and pins the QN locally—this comparison makes
    // silent drift impossible.
    expect(UserProfileQueries.me).toBe(UserQueries.me);
  });
});

describe("danger-zone QN-Pin (ProfileScreen-Konstanten)", () => {
  test("request-deletion + cancel-deletion can be dispatched under the pinned QNs", async () => {
    const seed = await seedLoginUser({ email: "danger@example.com", password: PASSWORD });
    const signedIn = signedInNow(seed);

    const requested = await stack.http.writeOk<{ status: string }>(
      UserDataRightsHandlers.requestDeletion,
      {},
      signedIn,
    );
    expect(requested.status).toBe("deletionRequested");

    const cancelled = await stack.http.writeOk<{ status: string }>(
      UserDataRightsHandlers.cancelDeletion,
      {},
      signedIn,
    );
    expect(cancelled.status).toBe("active");
  });
});
