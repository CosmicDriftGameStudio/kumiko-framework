// Accounts the boot seeds: the creator of a freshly scaffolded app, seeded WITHOUT a password and
// setting one through the real reset flow or entering over the Studio preview link, and the
// operator-created admins, who must log in under strict email verification.

import { beforeEach, describe, expect, test } from "bun:test";
import { createHmac, randomBytes } from "node:crypto";
import {
  type AuthEmailPasswordOptions,
  AuthErrors,
  AuthHandlers,
  createAuthEmailPasswordFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  seedAdminGuarded,
  seedTenant,
  seedTenantMembership,
  seedUser,
  seedUserWithPassword,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { BOOTSTRAP_ADMIN_EMAIL_ENV } from "@cosmicdrift/kumiko-bundled-features/foundation-shared";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  createTenantFeature,
  TenantHandlers,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  createUserFeature,
  USER_STATUS,
  userEntity,
  userTable,
} from "@cosmicdrift/kumiko-bundled-features/user";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createAnonymousUser, createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { KumikoBootError } from "@cosmicdrift/kumiko-framework/env";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import {
  emptyStackBeforeEachTest,
  outcomeOf,
  setupTestStackForSuite,
  storedEvents,
  updateRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { buildPreviewLoginConfig } from "../../boot-options/preview-login-option.ts";
import { resolveSeedShortcuts } from "../../boot-options/seed-shortcuts.ts";
import { applyStandardBootSeeds, runSeedFollowUps } from "../shared-boot-steps.ts";

registerMailTranslations("de", localeDeBundle);

const TENANT = { id: "00000000-0000-4000-8000-0000000000b1" as TenantId, key: "app", name: "App" };
const CREATOR_EMAIL = "creator@example.com";
const PASSWORD = "chosen-by-creator-12345";
const APP_RESET_URL = "https://app.example.com/reset-password";
const LOGIN_KEY = "k".repeat(64);
const withCreator = { [BOOTSTRAP_ADMIN_EMAIL_ENV]: CREATOR_EMAIL };

const { sent, ...transport } = createInMemoryTransport();
const previewLogin = buildPreviewLoginConfig({ loginKey: LOGIN_KEY }, CREATOR_EMAIL);
let landingPath: string | undefined;

const loginRoute = {
  membershipQuery: "tenant:query:memberships",
  loginHandler: AuthHandlers.login,
};
const featuresWithAuth = (authOptions: AuthEmailPasswordOptions) => [
  createConfigFeature(),
  createUserFeature(),
  createTenantFeature(),
  createTemplateResolverFeature(),
  createRendererFoundationFeature(),
  createRendererMailHtmlFeature(),
  createDeliveryFeature(),
  createAuthEmailPasswordFeature(authOptions),
];
const emailChannel = () =>
  createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" });

const stack = setupTestStackForSuite(() => ({
  features: [
    ...featuresWithAuth({
      passwordReset: {
        hmacSecret: randomBytes(32).toString("base64"),
        tokenTtlMinutes: 15,
        appUrl: APP_RESET_URL,
      },
    }),
    emailChannel(),
  ],
  extraContext: createDeliveryTestContext,
  authConfig: {
    ...loginRoute,
    ...(previewLogin && { previewLogin }),
    passwordReset: {
      requestHandler: AuthHandlers.requestPasswordReset,
      confirmHandler: AuthHandlers.resetPassword,
    },
  },
}));
const withoutResetFlow = setupTestStackForSuite(() => ({
  features: featuresWithAuth({}),
  authConfig: {
    ...loginRoute,
    ...(previewLogin && { previewLogin }),
    postAuthLanding: () => landingPath,
  },
}));
const strictVerification = setupTestStackForSuite(() => ({
  features: [
    ...featuresWithAuth({
      emailVerification: {
        hmacSecret: randomBytes(32).toString("base64"),
        tokenTtlMinutes: 60,
        mode: "strict",
        appUrl: "https://app.example.com/verify",
      },
    }),
    emailChannel(),
  ],
  extraContext: createDeliveryTestContext,
  authConfig: loginRoute,
}));

emptyStackBeforeEachTest(stack);
beforeEach(() => {
  sent.length = 0;
});

type Shortcuts = Parameters<typeof resolveSeedShortcuts>[0];
type OwnerOptions = Omit<NonNullable<Shortcuts["bootstrapAdminFromEnv"]>, "tenant">;

const seedsOf = (shortcuts: Shortcuts, envSource: Record<string, string>) =>
  resolveSeedShortcuts(shortcuts, { envSource, hasAuth: true, hasAuthAdmin: false });

async function bootSeeds(
  target: TestStack,
  seeds: Pick<Parameters<typeof applyStandardBootSeeds>[0], "admin" | "shortcutSeeds">,
) {
  const { followUps } = await applyStandardBootSeeds({
    db: target.db,
    registry: target.registry,
    cipher: undefined,
    processName: "test",
    ...seeds,
  });
  await runSeedFollowUps(followUps, { dispatcher: target.dispatcher, registry: target.registry });
}

const ownerSeeds = (options: OwnerOptions = {}, envSource: Record<string, string> = withCreator) =>
  seedsOf({ bootstrapAdminFromEnv: { tenant: TENANT, ...options } }, envSource);

const bootOwner = (options?: OwnerOptions, target: TestStack = stack) =>
  bootSeeds(target, { admin: undefined, shortcutSeeds: ownerSeeds(options) });

/** "session" when the login handed out a token, else status and reason. */
async function login(password: string, email = CREATOR_EMAIL, target: TestStack = stack) {
  const res = await target.http.raw("POST", "/api/auth/login", { email, password });
  const { token } = await res.clone().json();
  return typeof token === "string" ? "session" : outcomeOf(res);
}

function rolesOf(raw: unknown): unknown {
  return typeof raw === "string" ? JSON.parse(raw) : raw;
}

/** The creator's only account with the roles of its memberships in the app's tenant. */
async function creator(target: TestStack = stack) {
  const rows = await selectMany(target.db, userTable, { email: CREATOR_EMAIL });
  expect(rows).toHaveLength(1);
  const id = String(rows[0]?.["id"]);
  const memberships = await selectMany(target.db, tenantMembershipsTable, {
    userId: id,
    tenantId: TENANT.id,
  });
  return {
    id,
    passwordHash: rows[0]?.["passwordHash"] ?? null,
    emailVerified: rows[0]?.["emailVerified"],
    roles: rolesOf(rows[0]?.["roles"]) ?? [],
    memberships: memberships.map((row) => rolesOf(row["roles"])),
  };
}

const creatorMails = () => sent.filter((mail) => mail.to === CREATOR_EMAIL);

function mailedToken(): string {
  expect(creatorMails()).toHaveLength(1);
  const token = creatorMails()[0]?.text?.match(/\?token=([^&\s\]]+)/)?.[1];
  if (token === undefined) throw new Error("mail with token missing");
  return decodeURIComponent(token);
}

async function setPassword(token: string) {
  const body = { token, newPassword: PASSWORD };
  expect((await stack.http.raw("POST", "/api/auth/reset-password", body)).status).toBe(200);
}

async function choosePasswordThroughReset() {
  const path = "/api/auth/request-password-reset";
  expect((await stack.http.raw("POST", path, { email: CREATOR_EMAIL })).status).toBe(200);
  await setPassword(mailedToken());
}

describe("bootstrap admin seed", () => {
  test("seeds a verified SystemAdmin without a password, Admin and TenantAdmin here", async () => {
    await bootOwner();
    expect(await creator()).toEqual({
      id: expect.any(String),
      passwordHash: null,
      emailVerified: true,
      roles: [ROLES.SystemAdmin],
      memberships: [["Admin", ROLES.TenantAdmin]],
    });
  });

  test("login is refused until the reset flow sets a password", async () => {
    await bootOwner();
    expect(await login(PASSWORD)).toBe(`422 ${AuthErrors.invalidCredentials}`);
    await choosePasswordThroughReset();
    expect(await login(PASSWORD)).toBe("session");
  });

  test("a second boot keeps the account and the chosen password", async () => {
    await bootOwner();
    await choosePasswordThroughReset();
    const before = await creator();

    await bootOwner();
    expect(await creator()).toEqual(before);
    expect(await login(PASSWORD)).toBe("session");
  });

  test("two instances booting at once create exactly one account", async () => {
    await Promise.all([bootOwner(), bootOwner()]);
    await creator();
  });

  test("an existing account with its own password is left untouched", async () => {
    await seedUserWithPassword(stack.db, {
      email: CREATOR_EMAIL,
      password: PASSWORD,
      displayName: "Someone else",
    });
    await bootOwner();

    expect(await creator()).toMatchObject({ emailVerified: false, roles: [], memberships: [] });
    // The password still checks out, only the membership is missing.
    expect(await login(PASSWORD)).toBe(`422 ${AuthErrors.noMembership}`);
  });

  test("a tenant that already has another member gets no bootstrap account", async () => {
    await seedTenant(stack.db, TENANT);
    const { id: userId } = await seedUserWithPassword(stack.db, {
      email: "owner-with-new-email@example.com",
      password: PASSWORD,
      displayName: "Owner",
    });
    const roles = ["Admin", ROLES.TenantAdmin];
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT.id, roles });

    await bootOwner();
    expect(await selectMany(stack.db, userTable)).toHaveLength(1);
    expect(await selectMany(stack.db, tenantMembershipsTable)).toHaveLength(1);
  });

  test("without the env var no account is seeded", async () => {
    await bootSeeds(stack, { admin: undefined, shortcutSeeds: ownerSeeds({}, {}) });
    expect(await selectMany(stack.db, userTable)).toEqual([]);
  });
});

describe("bootstrap admin set-password mail", () => {
  const sendSetPasswordMail = true;

  test("a new owner gets one mail whose link sets the password for 72 hours", async () => {
    await bootOwner({ sendSetPasswordMail });

    const token = mailedToken();
    expect(creatorMails()[0]?.subject).toMatch(/set your password/i);
    expect(creatorMails()[0]?.text).toContain(APP_RESET_URL);
    // Not the reset flow's 15 minutes.
    const hoursLeft = (Number(token.split(".")[1]) - Date.now()) / 3_600_000;
    expect(Math.abs(hoursLeft - 72)).toBeLessThan(5 / 60);
    await setPassword(token);
    expect(await login(PASSWORD)).toBe("session");
  });

  test("a retried seed in the same process still yields the follow-up", async () => {
    const [seed] = ownerSeeds({ sendSetPasswordMail });
    expect(await seed?.(stack.db)).toBeFunction();
    expect(await seed?.(stack.db)).toBeFunction();

    const [freshProcessSeed] = ownerSeeds({ sendSetPasswordMail });
    if (!freshProcessSeed) throw new Error("bootstrap seed missing");
    expect(await freshProcessSeed(stack.db)).toBeUndefined();
  });

  test("an anonymous caller cannot request the long-lived link", async () => {
    await bootOwner();
    const result = await stack.dispatcher.write(
      AuthHandlers.requestInitialPassword,
      { email: CREATOR_EMAIL },
      createAnonymousUser(TENANT.id),
    );
    expect(result.isSuccess).toBe(false);
    expect(creatorMails()).toEqual([]);
  });

  test("a second boot with the same owner sends no second mail", async () => {
    await bootOwner({ sendSetPasswordMail });
    await bootOwner({ sendSetPasswordMail });
    expect(creatorMails()).toHaveLength(1);
  });

  test("an account an interrupted boot left without membership is completed, mailed once", async () => {
    const { id } = await seedUser(stack.db, { email: CREATOR_EMAIL, displayName: "Admin" });
    await bootOwner({ sendSetPasswordMail });
    expect(creatorMails()).toHaveLength(1);
    expect(await creator()).toMatchObject({ id, memberships: [["Admin", ROLES.TenantAdmin]] });

    await bootOwner({ sendSetPasswordMail });
    expect(creatorMails()).toHaveLength(1);
  });

  test("without a password-reset flow the boot succeeds and no mail goes out", async () => {
    await bootOwner({ sendSetPasswordMail }, withoutResetFlow);
    await creator(withoutResetFlow);
    expect(creatorMails()).toEqual([]);
  });

  test("without the option no mail goes out", async () => {
    await bootOwner();
    await creator();
    expect(creatorMails()).toEqual([]);
  });
});

describe("bootstrap admin ensureRoles", () => {
  const topUp = { roles: ["Admin", "Editor"], ensureRoles: true };
  const membershipEvents = async () =>
    (await storedEvents(stack.db, {})).filter(({ type }) => type.startsWith("tenant-membership."));

  test.each([
    ["adds a missing role and keeps the others", ["Admin"], topUp, ["Admin", "Editor"], 1],
    ["is off by default", ["Admin"], { roles: topUp.roles }, ["Admin"], 0],
    ["never removes roles", topUp.roles, { ...topUp, roles: ["Admin"] }, topUp.roles, 0],
  ])("a later boot %s", async (_case, roles, laterBoot, expected, newEvents) => {
    await bootOwner({ roles });
    const before = await membershipEvents();
    await bootOwner(laterBoot);

    expect((await creator()).memberships).toEqual([expected]);
    expect(await membershipEvents()).toHaveLength(before.length + newEvents);
  });

  test("also tops up after the owner has set a password", async () => {
    await bootOwner({ roles: ["Admin"] });
    await choosePasswordThroughReset();
    await bootOwner(topUp);
    expect((await creator()).memberships).toEqual([["Admin", "Editor"]]);
  });

  test("never escalates a membership the bootstrap seed did not create", async () => {
    await seedTenant(stack.db, TENANT);
    const { id: userId } = await seedUser(stack.db, {
      email: CREATOR_EMAIL,
      displayName: "Same mail, other origin",
    });
    await seedTenantMembership(stack.db, {
      userId,
      tenantId: TENANT.id,
      roles: ["Member"],
      by: { ...createSystemUser(TENANT.id), id: "00000000-0000-4000-8000-0000000000f1" },
    });

    await bootOwner(topUp);
    expect((await creator()).memberships).toEqual([["Member"]]);
  });

  test("never reverts a role change a human made through the handler", async () => {
    await bootOwner({ roles: ["Admin"] });
    await stack.http.writeOk(
      TenantHandlers.updateMemberRoles,
      { userId: (await creator()).id, tenantId: TENANT.id, roles: ["Admin"] },
      createTestUser({ id: 7, tenantId: TENANT.id, roles: [ROLES.SystemAdmin] }),
    );
    await bootOwner(topUp);
    expect((await creator()).memberships).toEqual([["Admin"]]);
  });
});

describe("operator-created admins under strict email verification", () => {
  const loginStrict = (email: string) => login(PASSWORD, email, strictVerification);
  const adminOf = (email: string) => ({
    email,
    password: PASSWORD,
    displayName: "Admin",
    memberships: [
      { tenantId: TENANT.id, tenantKey: TENANT.key, tenantName: TENANT.name, roles: ["Admin"] },
    ],
  });
  const bootShortcut = (prefix: string, email: string, shortcut: Shortcuts) =>
    bootSeeds(strictVerification, {
      admin: undefined,
      shortcutSeeds: seedsOf(
        { demoTenant: TENANT, ...shortcut },
        { [`${prefix}_EMAIL`]: email, [`${prefix}_PASSWORD`]: PASSWORD },
      ),
    });

  test("the auth.admin seed logs in", async () => {
    const admin = adminOf("seed-admin@example.com");
    await bootSeeds(strictVerification, { admin, shortcutSeeds: [] });
    expect(await loginStrict(admin.email)).toBe("session");
  });

  test.each([
    ["DEMO_ADMIN", { demoAdminFromEnv: true }],
    ["DEMO_SYSADMIN", { sysadminFromEnv: true }],
  ])("the %s shortcut account logs in", async (prefix, shortcut) => {
    const email = `${prefix.toLowerCase()}@example.com`;
    await bootShortcut(prefix, email, shortcut);
    expect(await loginStrict(email)).toBe("session");
  });

  test("an unverified account becomes verified on the next boot", async () => {
    const email = "earlier-unverified@example.com";
    await seedAdminGuarded(strictVerification.db, { ...adminOf(email), emailVerified: false });
    expect(await loginStrict(email)).toBe(`422 ${AuthErrors.emailNotVerified}`);

    await bootShortcut("DEMO_ADMIN", email, { demoAdminFromEnv: true });
    expect(await loginStrict(email)).toBe("session");
  });

  test("emailVerified: false keeps the account locked", async () => {
    const email = "explicit-unverified@example.com";
    await bootShortcut("DEMO_ADMIN", email, { demoAdminFromEnv: { emailVerified: false } });
    expect(await loginStrict(email)).toBe(`422 ${AuthErrors.emailNotVerified}`);
  });
});

describe("Studio preview login", () => {
  const LINK_PATH = "/__kumiko/preview-login";
  const link = (secondsLeft: number, key = LOGIN_KEY) => {
    const exp = Math.floor(Date.now() / 1000) + secondsLeft;
    const sig = createHmac("sha256", key).update(`kumiko-preview-login:${exp}`).digest("hex");
    return `${LINK_PATH}?exp=${exp}&sig=${sig}`;
  };
  // A link is single-use per signature, so each one needs its own expiry.
  let linkLifetime = 10;
  const freshLink = () => link(linkLifetime++);

  async function follow(path: string, target: TestStack = stack) {
    const res = await target.http.raw("GET", path);
    const cookies = res.headers.getSetCookie().map((cookie) => cookie.split(";")[0] ?? "");
    return { status: res.status, location: res.headers.get("location"), cookies };
  }

  test("a valid link redirects to / and the cookies authenticate the owner", async () => {
    await bootOwner();
    const { status, location, cookies } = await follow(freshLink());
    expect({ status, location }).toEqual({ status: 302, location: "/" });

    const csrf = cookies.find((cookie) => cookie.startsWith("kumiko_csrf="))?.split("=")[1] ?? "";
    const me = await stack.http.raw(
      "POST",
      "/api/query",
      { type: "tenant:query:me", payload: {} },
      { cookie: cookies.join("; "), "x-csrf-token": csrf },
    );
    expect(me.status).toBe(200);
    expect((await me.json()).data.id).toBe(TENANT.id);
  });

  test.each([
    ["/app/orders", "/app/orders"],
    ["//evil.example", "/"],
    ["https://evil.example", "/"],
    [undefined, "/"],
  ])("postAuthLanding %p redirects to %s", async (configured, location) => {
    await bootOwner({}, withoutResetFlow);
    landingPath = configured;
    expect(await follow(freshLink(), withoutResetFlow)).toEqual({
      status: 302,
      location,
      cookies: expect.arrayContaining([expect.stringMatching(/^kumiko_auth=./)]),
    });
  });

  test.each([
    ["a wrong signature", () => link(60, "other-key")],
    ["an expired link", () => link(-5)],
    ["a far-future link", () => link(3600)],
    ["no signature", () => LINK_PATH],
  ])("%s answers 403", async (_case, path) => {
    await bootOwner();
    expect((await follow(path())).status).toBe(403);
  });

  test("a valid link before the owner exists answers 503", async () => {
    expect((await follow(freshLink())).status).toBe(503);
  });

  test("without the option the route does not exist", async () => {
    await bootOwner({}, strictVerification);
    expect((await follow(freshLink(), strictVerification)).status).toBe(404);
  });

  test("a link works once, the second use answers 403", async () => {
    await bootOwner();
    const path = freshLink();
    expect((await follow(path)).status).toBe(302);
    expect((await follow(path)).status).toBe(403);
  });

  test.each([USER_STATUS.Restricted, USER_STATUS.DeletionRequested, USER_STATUS.Deleted])(
    "an owner in status %s gets no session",
    async (status) => {
      await bootOwner();
      await updateRowViaEventStore(
        stack.db,
        { table: userTable, entity: userEntity, entityName: "user" },
        { email: CREATOR_EMAIL },
        { status },
      );
      expect(await follow(freshLink())).toMatchObject({ status: 503, cookies: [] });
    },
  );

  test("a loginKey under 32 characters is a boot error, an empty one means off", () => {
    expect(() => buildPreviewLoginConfig({ loginKey: "too-short" }, CREATOR_EMAIL)).toThrow(
      KumikoBootError,
    );
    expect(buildPreviewLoginConfig({ loginKey: "" }, CREATOR_EMAIL)).toBeUndefined();
  });
});
