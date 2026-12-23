// Where a new session lands: every route that creates one asks the same resolver of the app, and
// an unsafe or failing answer is left out without failing the login.

import { beforeEach, describe, expect, test } from "bun:test";
import type {
  PostAuthLandingArgs,
  PostAuthLandingResolver,
} from "@cosmicdrift/kumiko-framework/api";
import { PASSWORD } from "../../__tests__/account-stage.ts";
import { authStackForSuite, bearer, INVITE, SIGNUP, unusedEmail } from "./auth-stage.ts";

/** An invitation leads by its tenant, everything else by the highest role. */
const landingOfAnApp: PostAuthLandingResolver = ({ flow, tenantId, roles }) => {
  if (flow === "invite") return `/a/invited/${tenantId}`;
  return roles.includes("TenantAdmin") || roles.includes("Admin")
    ? "/a/vehicle-create"
    : "/a/profile";
};
let resolver = landingOfAnApp;
let asked: PostAuthLandingArgs[] = [];

const { stack, post, login, signIn, signupToken, inviteToken, accountInNewTenant } =
  authStackForSuite({
    mails: true,
    auth: { signup: SIGNUP, invite: INVITE },
    authConfig: {
      postAuthLanding: (args) => {
        asked.push(args);
        return resolver(args);
      },
    },
  });
beforeEach(() => {
  resolver = landingOfAnApp;
  asked = [];
});

const newAdmin = () => accountInNewTenant({ roles: ["Admin"] });
async function bodyOf(response: Response) {
  expect(response.status).toBe(200);
  return response.json();
}

test.each([
  ["TenantAdmin", "/a/vehicle-create"],
  ["User", "/a/profile"],
])("a login as %s lands on %s", async (role, landingPath) => {
  const { email } = await accountInNewTenant({ roles: [role] });
  expect(await bodyOf(await login(email))).toMatchObject({ landingPath });
});

test("a signup lands as the admin of the new tenant, whose key the resolver gets", async () => {
  const token = await signupToken(unusedEmail());
  const body = await bodyOf(await post("signup-confirm", { token, password: PASSWORD }));
  expect(body.landingPath).toBe("/a/vehicle-create");
  expect(body.tenantKey).toBeTypeOf("string");
  expect(asked).toEqual([expect.objectContaining({ flow: "signup", tenantKey: body.tenantKey })]);
});

describe("an accepted invitation lands in the inviting tenant", () => {
  test("for a signed-in user, with the invited role instead of that of the session", async () => {
    const { tenantId, ...admin } = await newAdmin();
    const invitee = await accountInNewTenant();
    const token = await inviteToken({ ...admin, tenantId }, invitee.email, "Editor");
    const session = await signIn(invitee);
    asked = [];

    const path = "/api/auth/invite-accept";
    const response = await stack.http.raw("POST", path, { token }, bearer(session.token));

    const landingPath = `/a/invited/${tenantId}`;
    expect(await bodyOf(response)).toMatchObject({ tenantId, landingPath });
    expect(asked).toEqual([
      expect.objectContaining({ flow: "invite", roles: ["Editor"], tenantId }),
    ]);
  });

  test("for an invitee with a login, not in their own tenant", async () => {
    const admin = await newAdmin();
    const { tenantId } = admin;
    const { email } = await accountInNewTenant();
    const token = await inviteToken(admin, email, "Editor");
    const response = await post("invite-accept-with-login", { token, email, password: PASSWORD });
    const landingPath = `/a/invited/${tenantId}`;
    expect(await bodyOf(response)).toMatchObject({ tenantId, landingPath });
  });

  test("for a newly registered user", async () => {
    const admin = await newAdmin();
    const { tenantId } = admin;
    const token = await inviteToken(admin, unusedEmail(), "Editor");
    const response = await post("invite-signup-complete", { token, password: PASSWORD });
    const landingPath = `/a/invited/${tenantId}`;
    expect(await bodyOf(response)).toMatchObject({ tenantId, landingPath });
  });
});

const throwing: PostAuthLandingResolver = () => {
  throw new Error("boom");
};
// @cast-boundary test — simulates a JS consumer bypassing the sync signature
const rejecting = (async () => {
  throw new Error("boom");
}) as unknown as PostAuthLandingResolver;

test.each<[string, PostAuthLandingResolver]>([
  ["a protocol-relative URL", () => "//evil.com"],
  ["an absolute URL", () => "https://evil.com"],
  ["a backslash", () => "/\\evil.com"],
  ["an empty string", () => ""],
  ["an error", throwing],
  ["a rejected promise", rejecting],
])("a resolver answering with %s does not land anywhere, the login works", async (_label, bad) => {
  resolver = bad;
  const response = await login((await accountInNewTenant()).email);
  expect(response.headers.get("set-cookie")).toContain("kumiko_auth=");
  const body = await bodyOf(response);
  expect(body.token).toBeTypeOf("string");
  expect(body).not.toHaveProperty("landingPath");
});
