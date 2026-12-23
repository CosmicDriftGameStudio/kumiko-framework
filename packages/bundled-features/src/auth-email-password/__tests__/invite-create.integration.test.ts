// Issuing an invitation: which role it may carry, how many are sent, and what ends it again.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  EXT_ASSIGNABLE_ROLE,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { type Account, storedAccount } from "../../__tests__/account-stage.ts";
import { createConfigFeature } from "../../config/index.ts";
import {
  collectAssignableAppRoles,
  createTenantFeature,
  TenantHandlers,
} from "../../tenant/index.ts";
import { INVITATION_STATUS, tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import {
  INVITE_CREATE_RECIPIENT_RATE_LIMIT,
  INVITE_CREATE_TENANT_RATE_LIMIT,
} from "../handlers/invite-create.write.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import {
  answerOf,
  answersInTurn,
  authStackForSuite,
  INVITE,
  mailsTo,
  unusedEmail,
} from "./auth-stage.ts";

const RECIPIENT_LIMIT = INVITE_CREATE_RECIPIENT_RATE_LIMIT.limit;
const TENANT_LIMIT = INVITE_CREATE_TENANT_RATE_LIMIT.limit;
const INVALID_TOKEN = `422 ${AuthErrors.invalidInviteToken}`;
const RATE_LIMITED = { code: "rate_limited", httpStatus: 429 };
const UNASSIGNABLE = "unassignable_membership_role";
const RESERVED = "reserved_membership_role";

// One role that an Admin may grant (default) and one that only a TenantAdmin may grant.
const appRoles = defineFeature("invite-assignable-roles-app", (r) => {
  r.requires({ features: ["tenant"] });
  r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: "PropertyManager" });
  r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: "Auditor", assignableFrom: "TenantAdmin" });
});

const { stack, sentMails, inviteToken, acceptInvitation, accountInNewTenant } = authStackForSuite({
  mails: true,
  identity: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature({ assignableAppRoles: collectAssignableAppRoles([appRoles]) }),
  ],
  features: [appRoles],
  auth: { invite: INVITE },
});

const newAdmin = (roles: string[] = ["Admin"]) => accountInNewTenant({ roles });
const inviteOk = (inviter: SessionUser, email: string, role = "User") =>
  stack.http.writeOk(AuthHandlers.inviteCreate, { email, role }, inviter);
const inviteErr = (inviter: SessionUser, email: string, role = "User") =>
  stack.http.writeErr(AuthHandlers.inviteCreate, { email, role }, inviter);
const invitationsTo = (email: string) => selectMany(stack.db, tenantInvitationsTable, { email });

describe("an invitation", () => {
  test("is stored as pending and mails the link, which the admin never gets to see", async () => {
    const admin = await newAdmin();
    const email = unusedEmail();

    const result = await inviteOk(admin, email, "Admin");

    expect(result).toMatchObject({ email, role: "Admin" });
    // With the token the admin could accept in the name of the invitee.
    expect(result).not.toHaveProperty("token");
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0]?.to).toBe(email);
    expect(sentMails[0]?.text).toContain(`${INVITE.appUrl}?token=`);
    expect(sentMails[0]?.html).toContain(`${INVITE.appUrl}?token&#x3D;`);
    expect(sentMails[0]?.html).toContain("Admin");
    const { tenantId } = admin;
    expect(await invitationsTo(email)).toEqual([
      expect.objectContaining({ status: "pending", role: "Admin", tenantId }),
    ]);
  });

  test("sent again keeps its row, mails a new link and ends the old one", async () => {
    const admin = await newAdmin();
    const invitee = await accountInNewTenant();
    const first = await inviteToken(admin, invitee.email, "Admin");
    const second = await inviteToken(admin, invitee.email, "Editor");

    expect(second).not.toBe(first);
    expect(sentMails).toHaveLength(2);
    expect(await invitationsTo(invitee.email)).toEqual([
      expect.objectContaining({ role: "Editor" }),
    ]);
    // Using the old link catches a double hash in its invalidation.
    expect(await answerOf(await acceptInvitation(invitee, first))).toBe(INVALID_TOKEN);
    expect(await answerOf(await acceptInvitation(invitee, second))).toBe("200");
  });
});

// Membership roles merge flat into the session: a reserved or global role in an invitation would
// open every handler that is meant for a SystemAdmin.
describe("the role of an invitation", () => {
  test.each([
    ["Admin", "SystemAdmin", RESERVED],
    ["Admin", "system", RESERVED],
    ["Admin", "all", RESERVED],
    ["Admin", "anonymous", RESERVED],
    ["TenantAdmin", "SystemAdmin", RESERVED],
    ["Admin", "TenantAdmin", UNASSIGNABLE],
    ["Admin", "CustomRole", UNASSIGNABLE],
    // Declared by the app, but only for a TenantAdmin.
    ["Admin", "Auditor", UNASSIGNABLE],
    ["Admin", "Undeclared", UNASSIGNABLE],
  ])("%s inviting %s → %s, no invitation, no mail", async (inviterRole, role, reason) => {
    const email = unusedEmail();
    const { details } = await inviteErr(await newAdmin([inviterRole]), email, role);
    expect(details).toMatchObject({ reason, role });
    expect(await invitationsTo(email)).toEqual([]);
    expect(sentMails).toEqual([]);
  });

  test.each([
    ["Admin", "Admin"],
    ["TenantAdmin", "TenantAdmin"],
    ["TenantAdmin", "Admin"],
    ["TenantAdmin", "Editor"],
    ["TenantAdmin", "User"],
    ["Admin", "PropertyManager"],
  ])("%s can invite %s", async (inviterRole, role) => {
    const inviter = await newAdmin([inviterRole]);
    expect(await inviteOk(inviter, unusedEmail(), role)).toMatchObject({ role });
  });

  test.each([
    ["a tenant admin", ["Admin"]],
    ["a SystemAdmin session", ["SystemAdmin", "Admin"]],
  ])("system-invite-create over HTTP is refused with 403 for %s", async (_who, roles) => {
    const payload = { email: unusedEmail(), role: "User" };
    const inviter = { ...(await newAdmin()), roles };
    const { httpStatus } = await stack.http.writeErr(
      AuthHandlers.systemInviteCreate,
      payload,
      inviter,
    );
    expect(httpStatus).toBe(403);
    expect(await invitationsTo(payload.email)).toEqual([]);
    expect(sentMails).toEqual([]);
  });
});

// The hook runs after the default elevation guard and can only restrict further.
describe("an app with its own canAssignRole", () => {
  const gated = authStackForSuite({
    mails: true,
    auth: {
      invite: {
        ...INVITE,
        canAssignRole: (inviterRoles, role) =>
          role !== "Admin" || inviterRoles.includes("SpecialAdmin"),
      },
    },
  });

  test("refuses what the default would allow a TenantAdmin, without invitation or mail", async () => {
    const inviter = await gated.accountInNewTenant({ roles: ["TenantAdmin"] });
    const payload = { email: unusedEmail(), role: "Admin" };
    const refused = await gated.stack.http.writeErr(AuthHandlers.inviteCreate, payload, inviter);
    expect(refused.details).toMatchObject({ reason: UNASSIGNABLE, role: "Admin" });
    const { email } = payload;
    expect(await selectMany(gated.stack.db, tenantInvitationsTable, { email })).toEqual([]);
    expect(gated.sentMails).toEqual([]);
  });

  test("lets through whom it allows", async () => {
    const inviter = await gated.accountInNewTenant({ roles: ["TenantAdmin", "SpecialAdmin"] });
    const payload = { email: unusedEmail(), role: "Admin" };
    const result = await gated.stack.http.writeOk(AuthHandlers.inviteCreate, payload, inviter);
    expect(result).toMatchObject({ role: "Admin" });
  });
});

describe("the number of invitations", () => {
  const inviteTimes = async (times: number, inviter: SessionUser, emailOf: () => string) => {
    for (let sent = 0; sent < times; sent++) await inviteOk(inviter, emailOf());
    expect(sentMails).toHaveLength(times);
  };

  test("to one address is limited, plus variants included, but only for that address", async () => {
    const admin = await newAdmin();
    const variant = `carol+${crypto.randomUUID()}@example.com`;
    await inviteTimes(RECIPIENT_LIMIT, admin, () => "carol@example.com");

    expect(await inviteErr(admin, variant)).toMatchObject(RATE_LIMITED);
    expect(sentMails).toHaveLength(RECIPIENT_LIMIT);
    expect(await invitationsTo(variant)).toEqual([]);

    const other = unusedEmail();
    await inviteOk(admin, other);
    expect(mailsTo(sentMails, other)).toHaveLength(1);
    expect(sentMails).toHaveLength(RECIPIENT_LIMIT + 1);
  });

  test("to one address does not count in another tenant", async () => {
    const admin = await newAdmin();
    const email = unusedEmail();
    await inviteTimes(RECIPIENT_LIMIT, admin, () => email);
    expect(await inviteErr(admin, email)).toMatchObject(RATE_LIMITED);

    await inviteOk(await newAdmin(), email);
    expect(mailsTo(sentMails, email)).toHaveLength(RECIPIENT_LIMIT + 1);
  });

  test("from one tenant is limited per day, another tenant can still invite", async () => {
    const admin = await newAdmin();
    await inviteTimes(TENANT_LIMIT, admin, unusedEmail);

    expect(await inviteErr(admin, unusedEmail())).toMatchObject(RATE_LIMITED);
    expect(sentMails).toHaveLength(TENANT_LIMIT);

    await inviteOk(await newAdmin(), unusedEmail());
    expect(sentMails).toHaveLength(TENANT_LIMIT + 1);
  });

  test("is not used up by a member without the right to invite", async () => {
    const admin = await newAdmin();
    const email = unusedEmail();
    const member = { ...admin, roles: ["User"] };
    const invite = () =>
      stack.http.write(AuthHandlers.inviteCreate, { email, role: "User" }, member);
    const refusals = await answersInTurn(TENANT_LIMIT + 1, invite);
    expect(refusals).toEqual(Array(TENANT_LIMIT + 1).fill("403 access_denied"));

    await inviteOk(admin, email);
    expect(mailsTo(sentMails, email)).toHaveLength(1);
  });

  test("is unlimited for system-invite-create", async () => {
    const { tenantId } = await newAdmin();
    const payload = { email: unusedEmail(), role: "User" };
    const system = createSystemUser(tenantId);
    for (let sent = 0; sent < RECIPIENT_LIMIT + 1; sent++) {
      const result = await stack.dispatcher.write(AuthHandlers.systemInviteCreate, payload, system);
      expect(result.isSuccess).toBe(true);
    }
    expect(mailsTo(sentMails, payload.email)).toHaveLength(RECIPIENT_LIMIT + 1);
  });
});

describe("an open invitation", () => {
  const membershipsIn = ({ tenantId }: SessionUser, { id: userId }: Account) =>
    selectMany(stack.db, tenantMembershipsTable, { userId, tenantId });
  const addMember = ({ tenantId }: SessionUser, { id: userId }: Account) =>
    seedTenantMembership(stack.db, { userId, tenantId, roles: ["Editor"] });
  const removeMember = ({ tenantId }: SessionUser, { id: userId }: Account) =>
    stack.http.writeOk(
      TenantHandlers.removeMember,
      { userId, tenantId },
      { id: "system-admin", tenantId, roles: ["SystemAdmin"] },
    );
  const statusOf = async (email: string) =>
    (await invitationsTo(email)).map((row) => row["status"]);
  const cancel = async (admin: SessionUser, email: string) => {
    const [invitation] = await invitationsTo(email);
    const payload = { invitationId: invitation?.["id"] };
    await stack.http.writeOk("tenant:write:cancel-invitation", payload, admin);
  };

  test("ends with the removal of the member, those to other addresses stay", async () => {
    const admin = await newAdmin();
    const member = await accountInNewTenant();
    await addMember(admin, member);
    const token = await inviteToken(admin, member.email, "Admin");
    const other = unusedEmail();
    await inviteOk(admin, other, "Editor");

    await removeMember(admin, member);

    expect(await answerOf(await acceptInvitation(member, token))).toBe(INVALID_TOKEN);
    expect(await statusOf(member.email)).toEqual([INVITATION_STATUS.cancelled]);
    expect(await membershipsIn(admin, member)).toEqual([]);
    expect(await statusOf(other)).toEqual([INVITATION_STATUS.pending]);
  });

  test("from before the membership does not let a removed member in again", async () => {
    const admin = await newAdmin();
    const member = await accountInNewTenant();
    const token = await inviteToken(admin, member.email, "Admin");
    await addMember(admin, member);
    await removeMember(admin, member);

    expect(await answerOf(await acceptInvitation(member, token))).toBe(INVALID_TOKEN);
    expect(await membershipsIn(admin, member)).toEqual([]);
  });

  test("can be cancelled: its link is dead and only the others are listed", async () => {
    const admin = await newAdmin();
    const invitee = await storedAccount(stack);
    const token = await inviteToken(admin, invitee.email, "Admin");
    const other = unusedEmail();
    await inviteOk(admin, other, "Editor");

    await cancel(admin, invitee.email);

    expect(await statusOf(invitee.email)).toEqual(["cancelled"]);
    expect(await answerOf(await acceptInvitation(invitee, token))).toBe(INVALID_TOKEN);
    expect(await stack.http.queryOk<object[]>("tenant:query:invitations", {}, admin)).toEqual([
      expect.objectContaining({ email: other, status: "pending" }),
    ]);
  });
});
