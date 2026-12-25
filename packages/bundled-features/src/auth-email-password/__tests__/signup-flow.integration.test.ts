// Self-signup: request, activation link, confirmation, and the account that comes out of it.

import { beforeEach, describe, expect, test } from "bun:test";
import { LOCALE_HEADER_NAME } from "@cosmicdrift/kumiko-framework/api";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { PASSWORD } from "../../__tests__/account-stage.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { tierAssignmentEntity } from "../../tier-engine/entity.ts";
import { createTierEngineFeature } from "../../tier-engine/feature.ts";
import { userTable } from "../../user/schema/user.ts";
import { AuthErrors } from "../web/constants.ts";
import { answerOf, authStackForSuite, SIGNUP, unusedEmail } from "./auth-stage.ts";

const INVALID_TOKEN = `422 ${AuthErrors.invalidSignupToken}`;
const tierAssignmentTable = buildEntityTable(tierAssignmentEntity);

// A signup creates user, tenant and membership outside their own handlers, where the hooks of an
// app are easily left out. The tenant's hook is the one of the tier engine.
const hookCalls: string[] = [];
const hooksOfAnApp = defineFeature("signup-hooks-app", (r) => {
  r.requires({ features: ["user", "tenant"] });
  r.hook({
    type: "postSave",
    target: { allOf: "user" },
    handler: async ({ isNew }) => {
      if (isNew) hookCalls.push("user");
    },
  });
  r.hook({
    type: "postSave",
    target: { allOf: "tenant-membership" },
    handler: async ({ isNew }, { user }) => {
      if (isNew) hookCalls.push(`membership, acting in ${user.tenantId}`);
    },
  });
  // The claim echoes the tenant of the new session: the hook has to see the new account.
  r.authClaims(async (user) => ({ tenant: user.tenantId }));
});

registerMailTranslations("de", localeDeBundle);

const { stack, sentMails, post, login, signupToken } = authStackForSuite({
  mails: true,
  features: [
    createTierEngineFeature({ defaultTier: "free", tierMap: { free: { features: [], caps: {} } } }),
    hooksOfAnApp,
  ],
  auth: { signup: SIGNUP },
});
beforeEach(() => {
  hookCalls.length = 0;
});

const confirm = (token: string, password = PASSWORD) => post("signup-confirm", { token, password });
const usersWith = (email: string) => selectMany(stack.db, userTable, { email });
const membershipsOf = (userId: string) => selectMany(stack.db, tenantMembershipsTable, { userId });

describe("requesting a signup", () => {
  test("mails the activation link", async () => {
    const email = unusedEmail();
    const response = await post("signup-request", { email });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isSuccess: true });
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0]?.to).toBe(email);
    expect(sentMails[0]?.text).toContain(`${SIGNUP.appUrl}?token=`);
    expect(sentMails[0]?.html).toContain(`${SIGNUP.appUrl}?token&#x3D;`);
  });

  test("puts a safe returnTo next to the token", async () => {
    await signupToken(unusedEmail(), { returnTo: "/a/start?plan=pro" });
    expect(sentMails[0]?.text).toMatch(/\?token=[^&\s]+&returnTo=%2Fa%2Fstart%3Fplan%3Dpro/);
  });

  test.each([
    ["an open-redirect path", "//evil.example"],
    ["an overlong value", `/${"a".repeat(5000)}`],
  ])("leaves out %s as returnTo, but still sends the mail", async (_label, returnTo) => {
    await signupToken(unusedEmail(), { returnTo });
    expect(sentMails[0]?.text).toContain(`${SIGNUP.appUrl}?token=`);
    expect(sentMails[0]?.text).not.toContain("returnTo");
  });

  test("again mails a new link and ends the old one", async () => {
    const email = unusedEmail();
    const first = await signupToken(email);
    const second = await signupToken(email);
    expect(second).not.toBe(first);
    // Using the old link catches a double hash in its invalidation.
    expect(await answerOf(await confirm(first))).toBe(INVALID_TOKEN);
    expect(await answerOf(await confirm(second))).toBe("200");
  });

  test("with a malformed body looks like a success and sends nothing", async () => {
    expect((await post("signup-request", { wrong: "shape" })).status).toBe(200);
    expect(sentMails).toEqual([]);
  });
});

describe("describing a signup link", () => {
  const info = async (token: string) => (await post("signup-link-info", { token })).json();

  test("masks the address of a live link without consuming it", async () => {
    const token = await signupToken("anna@example.com");
    expect(await info(token)).toEqual({ isSuccess: true, data: { maskedEmail: "a***@e***.com" } });
    expect(await answerOf(await confirm(token))).toBe("200");
    expect(await info(token)).toEqual({ isSuccess: true, data: {} });
  });

  test("says nothing about an unknown token", async () => {
    expect(await info("nonexistent-token-xxxxxxxxxx")).toEqual({ isSuccess: true, data: {} });
  });
});

describe("confirming a signup", () => {
  test("creates user, tenant, membership and tier, runs the hooks and signs in", async () => {
    const email = unusedEmail();
    const response = await confirm(await signupToken(email));

    expect(response.status).toBe(200);
    const cookies = response.headers.get("set-cookie");
    expect(cookies).toContain("kumiko_auth=");
    expect(cookies).toContain("kumiko_csrf=");
    const body = await response.json();
    const { token, user, tenantKey } = body;
    const { tenantId } = user;
    expect(body.isSuccess).toBe(true);
    expect(user.roles).toContain("TenantAdmin");
    // Without postAuthLanding the field is missing, not undefined.
    expect(body).not.toHaveProperty("landingPath");

    expect(await usersWith(email)).toEqual([
      expect.objectContaining({
        id: user.id,
        emailVerified: true,
        passwordHash: expect.stringMatching(/./),
      }),
    ]);
    expect(tenantKey).toMatch(/./);
    expect(tenantKey).not.toContain(email);
    expect(await selectMany(stack.db, tenantTable, { id: tenantId })).toEqual([
      expect.objectContaining({ key: tenantKey, name: tenantKey }),
    ]);
    const memberships = await membershipsOf(user.id);
    expect(memberships.map((row) => row["tenantId"])).toEqual([tenantId]);
    expect(parseRoles(memberships[0]?.["roles"])).toContain("TenantAdmin");
    expect(await selectMany(stack.db, tierAssignmentTable, { tenantId })).toEqual([
      expect.objectContaining({ tier: "free" }),
    ]);
    expect(hookCalls.sort()).toEqual([`membership, acting in ${tenantId}`, "user"]);

    const session = await stack.jwt.verify(token);
    expect(session.tenantId).toBe(tenantId);
    expect(session.claims).toEqual({ "signup-hooks-app:tenant": tenantId });
    expect(session.locale).toBeUndefined();
    expect(await answerOf(await login(email))).toBe("200");
  });

  test("with X-Locale stores the locale and has it in the first session", async () => {
    const email = unusedEmail();
    const payload = { token: await signupToken(email), password: PASSWORD };
    const headers = { [LOCALE_HEADER_NAME]: "de-DE" };
    const response = await stack.http.raw("POST", "/api/auth/signup-confirm", payload, headers);
    expect(response.status).toBe(200);
    const session = await stack.jwt.verify((await response.json()).token);
    expect(session.locale).toBe("de-DE");
    expect(await usersWith(email)).toEqual([expect.objectContaining({ locale: "de-DE" })]);
  });

  test("works once; a used link is refused like an unknown one", async () => {
    const token = await signupToken(unusedEmail());
    expect(await answerOf(await confirm(token))).toBe("200");
    expect(await answerOf(await confirm(token, "another-pw-9876"))).toBe(INVALID_TOKEN);
    expect(await answerOf(await confirm("nonexistent-token-xxxxxxxxxx"))).toBe(INVALID_TOKEN);
  });

  test.each([
    ["too short", "tiny"],
    ["common", "password1"],
  ])("refuses a %s password and creates no user", async (_label, password) => {
    const email = unusedEmail();
    expect((await confirm(await signupToken(email), password)).status).toBe(400);
    expect(await usersWith(email)).toEqual([]);
  });

  test("gives each tenant a key of its own", async () => {
    const keys = new Set<string>();
    for (let signup = 0; signup < 3; signup++) {
      const response = await confirm(await signupToken(unusedEmail()));
      expect(response.status).toBe(200);
      keys.add((await response.json()).tenantKey);
    }
    expect(keys.size).toBe(3);
  });

  test("for a registered address takes over nothing and creates nothing", async () => {
    const email = unusedEmail();
    const { user } = await (await confirm(await signupToken(email))).json();
    const usersBefore = await usersWith(email);
    expect(usersBefore).toHaveLength(1);
    const tenantsBefore = await selectMany(stack.db, tenantTable);

    // The request cannot tell that the address is taken, so it mails a link as usual.
    const response = await confirm(await signupToken(email), "attacker-chosen-pw-9999");

    expect(await answerOf(response)).toBe(`422 ${AuthErrors.signupEmailAlreadyRegistered}`);
    expect(response.headers.get("set-cookie") ?? "").not.toContain("kumiko_auth=");
    expect(await selectMany(stack.db, tenantTable)).toHaveLength(tenantsBefore.length);
    expect(await membershipsOf(user.id)).toHaveLength(1);
    const usersAfter = await usersWith(email);
    expect(usersAfter.map((row) => row["passwordHash"])).toEqual(
      usersBefore.map((row) => row["passwordHash"]),
    );
    expect(await answerOf(await login(email))).toBe("200");
    expect((await login(email, "attacker-chosen-pw-9999")).status).not.toBe(200);
  });
});

describe("the language of the activation mail", () => {
  // The language of the app is German here, and it is in the path of its links.
  const german = authStackForSuite({
    mails: true,
    auth: {
      signup: {
        ...SIGNUP,
        locale: "de",
        appUrl: (locale) => `https://app.example.com/${locale}/activate`,
      },
    },
  });
  const requestIn = async (
    stage: Pick<typeof german, "stack" | "sentMails">,
    headers: Record<string, string>,
  ) => {
    const payload = { email: unusedEmail() };
    const path = "/api/auth/signup-request";
    expect((await stage.stack.http.raw("POST", path, payload, headers)).status).toBe(200);
    expect(stage.sentMails).toHaveLength(1);
    return stage.sentMails[0];
  };

  test.each([
    ["German with X-Locale: de", { [LOCALE_HEADER_NAME]: "de" }, "Konto aktivieren"],
    ["English without it", {}, "Activate your account"],
  ])("is %s", async (_label, headers, subject) => {
    expect((await requestIn({ stack, sentMails }, headers))?.subject).toContain(subject);
  });

  test("is that of the app without X-Locale, never English", async () => {
    const mail = await requestIn(german, {});
    expect(mail?.subject).toContain("Konto aktivieren");
    expect(mail?.text).toContain("https://app.example.com/de/activate?token=");
  });

  test("also decides the link when the app builds it from the locale", async () => {
    const mail = await requestIn(german, { [LOCALE_HEADER_NAME]: "en" });
    expect(mail?.text).toContain("https://app.example.com/en/activate?token=");
    expect(mail?.html).toContain("https://app.example.com/en/activate?token&#x3D;");
  });
});
