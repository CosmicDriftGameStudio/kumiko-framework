import { describe, expect, test } from "bun:test";
import { createAuthMfaFeature } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { TenantHandlers } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenant, setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  apiCommand,
  apiQuery,
  apiWrite,
  createHttpApi,
  csrfFetch,
  loginViaApi,
} from "../e2e/auth-kit";
import { waitForProjection } from "../e2e/poll";
import type { SeededTenant, SeedPart } from "../index";
import { withSession } from "../seed-types";
import { NOTE_CREATE, NOTE_LIST, noteFeature, seededAppForSuite } from "./seeded-app";

const BASE32_SECRET = /^[A-Z2-7]+$/;

describe("e2e kit over real HTTP", () => {
  const app = seededAppForSuite();

  test("loginViaApi authenticates the context; apiWrite/apiQuery echo the CSRF token", async () => {
    const seeded = await app.seedTenant();
    const context = await app.newContext();

    const noCookies = await csrfFetch(context, "/api/query", { type: NOTE_LIST, payload: {} });
    expect(noCookies.status()).toBeGreaterThanOrEqual(401);

    await loginViaApi(context, seeded.admin);
    await apiWrite(context, NOTE_CREATE, { title: "over http" });
    expect(await apiQuery<string[]>(context, NOTE_LIST)).toEqual(["over http"]);
  });

  test("loginViaApi names the account and status when the login is refused", async () => {
    const nobody = { email: "nobody@example.test", password: "wrong" };

    await expect(loginViaApi(await app.newContext(), nobody)).rejects.toThrow(
      /nobody@example\.test.*\/api\/auth\/login/,
    );
  });

  test("createHttpApi.writeErr returns the typed error with the HTTP status", async () => {
    const anonymous = createHttpApi(await app.newContext());

    const denied = await anonymous.writeErr(NOTE_CREATE, { title: "nope" });

    expect(denied.httpStatus).toBeGreaterThanOrEqual(401);
    expect(typeof denied.code).toBe("string");
    await expect(anonymous.writeOk(NOTE_CREATE, { title: "nope" })).rejects.toThrow(
      /Expected write ".*" to succeed/,
    );
  });

  test("apiCommand rejects an unknown command instead of reporting acceptance", async () => {
    const context = await app.newContext();

    await expect(apiCommand(context, "does-not-exist:command:x", {})).rejects.toThrow(
      /Expected command/,
    );
  });

  test("the same SeedPart seeds an in-process tenant and a tenant reached over HTTP", async () => {
    const seedNote: SeedPart = async ({ tenant }) => {
      await tenant.api.writeOk(NOTE_CREATE, { title: `note of ${tenant.members.length} members` });
    };
    const seeded = await app.seedTenant({ members: 1 });
    const api = await app.apiOf(seeded.admin);
    const overHttp: SeededTenant = {
      ...seeded,
      admin: withSession(seeded.admin, seeded.id, ["TenantAdmin"]),
      members: seeded.members.map((member) => withSession(member, seeded.id, ["Member"])),
      addUser: () => Promise.reject(new Error("not needed here")),
      api,
      apiAs: () => api,
    };
    const stack = await setupAppTestStack([noteFeature]);
    try {
      const inProcess = await seedTenant(stack, { users: 1, with: [seedNote] });
      await seedNote({ tenant: overHttp });

      for (const tenant of [inProcess, overHttp]) {
        expect(await tenant.api.queryOk<string[]>(NOTE_LIST, {})).toEqual(["note of 1 members"]);
      }
    } finally {
      await stack.cleanup();
    }
  });
});

test("waitForProjection resolves once the read model catches up", async () => {
  let calls = 0;

  const value = await waitForProjection(
    async () => ++calls,
    (count) => count >= 3,
  );

  expect(value).toBe(3);
});

describe("e2e kit under an MFA-required policy", () => {
  const app = seededAppForSuite([
    noteFeature,
    createAuthMfaFeature({
      setupTokenSecret: "mfa-required-setup-token-secret-at-least-32-bytes",
      challengeTokenSecret: "mfa-required-challenge-secret-at-least-32-bytes",
      issuer: "Kumiko Test",
      requiredPolicy: "admins",
    }),
  ]);

  test.each([
    ["mfa: 'totp'", { mfa: "totp" as const }],
    ["no options, because the policy demands it", undefined],
  ])(
    "seedTenant with %s enrolls the admin; a login needs the challenge",
    async (_label, options) => {
      await app.withSeedFixture(async (seedTenantFixture) => {
        const tenant = await seedTenantFixture(options);

        expect(tenant.admin.mfaTotpSecret).toMatch(BASE32_SECRET);
        // The fixture's own login plus a fresh one through tenant.api each pass the MFA step.
        expect(await tenant.api.queryOk<string[]>(NOTE_LIST, {})).toEqual([]);
        await tenant.api.writeOk(NOTE_CREATE, { title: "behind mfa" });
        expect(await tenant.api.queryOk<string[]>(NOTE_LIST, {})).toEqual(["behind mfa"]);
        const again = await app.apiOf(tenant.admin);
        expect(await again.queryOk<string[]>(NOTE_LIST, {})).toEqual(["behind mfa"]);

        const { email, password } = tenant.admin;
        await expect(loginViaApi(await app.newContext(), { email, password })).rejects.toThrow(
          /needs MFA/,
        );
      });
    },
  );

  test("addUser({ mfa: 'totp' }) enrolls a member who logs in once promoted to admin", async () => {
    await app.withSeedFixture(async (seedTenantFixture, browserRequest) => {
      const tenant = await seedTenantFixture({ mfa: "totp" });

      const member = await tenant.addUser([ROLES.Member], { mfa: "totp" });
      expect(member.mfaTotpSecret).toMatch(BASE32_SECRET);

      // The admin's own cookie jar (the fixture's context) survived the member's enrollment.
      expect(await createHttpApi(browserRequest).queryOk<string[]>(NOTE_LIST, {})).toEqual([]);

      await tenant.api.writeOk(TenantHandlers.updateMemberRoles, {
        userId: member.id,
        roles: [ROLES.TenantAdmin],
      });

      const promoted = await app.apiOf(member);
      await promoted.writeOk(NOTE_CREATE, { title: "by promoted member" });
      expect(await promoted.queryOk<string[]>(NOTE_LIST, {})).toEqual(["by promoted member"]);
    });
  });

  test("an admin seeded without mfa is blocked by the policy until enrolled", async () => {
    const seeded = await app.seedTenant();
    const context = await app.newContext();

    await expect(loginViaApi(context, seeded.admin)).rejects.toThrow(/needs MFA/);

    const denied = await csrfFetch(context, "/api/query", { type: NOTE_LIST, payload: {} });
    expect(denied.status()).toBeGreaterThanOrEqual(401);
  });
});
