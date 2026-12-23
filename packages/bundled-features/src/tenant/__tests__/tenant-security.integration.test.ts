// Who may invite, list and re-role members, and with which roles, over real HTTP. Removing and
// signing out members is in member-removal, the rows of team:list are in team-list.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  access,
  createSystemUser,
  defineFeature,
  EXT_ASSIGNABLE_ROLE,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  colleagueOf,
  expectErrorIncludes,
  expectSuccess,
  rolesOf as rolesAllowedBy,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createTenantFeature } from "../feature.ts";
import { updateInvitationViaEventStore } from "../testing.ts";
import { MEMBERS_SCREEN_ID, TenantHandlers, TenantQueries } from "../web/constants.ts";
import { invitingApp, operatorIn } from "./tenant-suite.ts";

const { addMember, cancelInvitation, updateMemberRoles } = TenantHandlers;
const RESERVED_ROLES = ["SystemAdmin", "system", "all", "anonymous"];

// Declares one role with the default (Admin) and one raised to TenantAdmin.
const appWithRoles = defineFeature("assignable-roles-app", (r) => {
  r.requires({ features: ["tenant"] });
  r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: "PropertyManager" });
  r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: "Auditor", assignableFrom: "TenantAdmin" });
});

const app = invitingApp([appWithRoles]);
const { stack, invite, newMember, rolesOf } = app;

let admin: SessionUser;
let foreign: TenantId;
beforeEach(async () => {
  admin = await app.newAdmin();
  foreign = await app.newTenant();
});

const eventsOfMembership = async (user: SessionUser) => {
  const [membership] = await app.membershipsOf(user);
  return storedEvents(stack.db, { aggregateId: membership?.["id"] });
};

describe("the members surface is open to access.admin", () => {
  test("its handlers and queries share access.admin", () => {
    const { registry } = stack;
    const granted = [
      registry.getWriteHandler(AuthHandlers.inviteCreate),
      registry.getQueryHandler(TenantQueries.members),
      registry.getQueryHandler(TenantQueries.invitations),
      registry.getWriteHandler(cancelInvitation),
    ].map((handler) => rolesAllowedBy(handler?.access));
    expect(granted).toEqual(Array(4).fill([...access.admin]));
  });

  test("so does the members screen", () => {
    const screen = createTenantFeature().screens[MEMBERS_SCREEN_ID];
    expect(screen).toMatchObject({ access: { roles: access.admin } });
  });

  test("a regular User gets 403 on all of it", async () => {
    const user = await newMember(foreign);
    const roleChange = { userId: user.id, tenantId: foreign, roles: ["Admin"] };
    expect({
      members: await app.query(TenantQueries.members, {}, user),
      invitations: await app.query(TenantQueries.invitations, {}, user),
      teamList: await app.query(TenantQueries.teamList, {}, user),
      invite: await invite(user, "x@y.com"),
      updateMemberRoles: await app.write(updateMemberRoles, roleChange, user),
    }).toEqual({
      members: "403 access_denied",
      invitations: "403 access_denied",
      teamList: "403 access_denied",
      invite: "403 access_denied",
      updateMemberRoles: "403 access_denied",
    });
  });
});

describe("invitations", () => {
  const invitationsAs = (user: SessionUser) =>
    stack.http.queryOk<readonly Record<string, unknown>[]>(TenantQueries.invitations, {}, user);
  const membersAs = (user: SessionUser) =>
    stack.http.queryOk<readonly Record<string, unknown>[]>(TenantQueries.members, {}, user);

  test.each([
    ["User", "new@example.com"],
    ["TenantAdmin", "co-owner@example.com"],
  ])("a TenantAdmin invites a %s into their own tenant", async (role, email) => {
    const payload = { email, role };
    const answer = await stack.http.writeOk(AuthHandlers.inviteCreate, payload, admin);
    expect(answer).toMatchObject({ tenantId: admin.tenantId });
    expect(await app.invitationsFor(email)).toMatchObject([{ tenantId: admin.tenantId, role }]);
  });

  test.each([
    ...RESERVED_ROLES.map((role) => ["TenantAdmin", role, "reserved_membership_role"]),
    ["TenantAdmin", "SuperCustomRole", "unassignable_membership_role"],
    ["Admin", "TenantAdmin", "unassignable_membership_role"],
  ])("a %s cannot invite a %s: %s", async (callerRole, role, reason) => {
    const caller = await newMember(admin.tenantId, [callerRole]);
    const email = "escalate@example.com";
    const err = await stack.http.writeErr(AuthHandlers.inviteCreate, { email, role }, caller);
    expect(err).toMatchObject({ httpStatus: 403, code: "access_denied", details: { reason } });
    expect(await app.invitationsFor(email)).toEqual([]);
    expect(app.mailsTo(email)).toEqual([]);
  });

  test("a TenantAdmin lists members and pending invitations of their own tenant only", async () => {
    const foreignAdmin = await newMember(foreign, ["TenantAdmin"]);
    expect(await invite(foreignAdmin, "foreign-pending@example.com")).toBe("200");
    await invite(admin, "pending@example.com", "Editor");
    const named = await newMember(admin.tenantId, ["User"], { email: "named@example.com" });

    const members = await membersAs(admin);
    expect(members.map((member) => member["userId"]).sort()).toEqual([admin.id, named.id].sort());
    expect(members).toContainEqual(
      expect.objectContaining({ userId: named.id, email: "named@example.com" }),
    );
    expect(await invitationsAs(admin)).toMatchObject([{ email: "pending@example.com" }]);
  });

  test("rows carry an allowlist of fields, globalRoles only for a SystemAdmin", async () => {
    const email = "allowlist@example.com";
    await invite(admin, email, "Editor");
    const change = { globalRoles: ["SystemAdmin"] };
    await updateInvitationViaEventStore(stack.db, email, change, admin.tenantId);

    const [asTenantAdmin = {}] = await invitationsAs(admin);
    expect(Object.keys(asTenantAdmin).sort()).toEqual([
      "email",
      "expiresAt",
      "id",
      "insertedAt",
      "invitedBy",
      "role",
      "status",
      "tenantId",
      "version",
    ]);
    expect(await invitationsAs(operatorIn(admin))).toMatchObject([{ email, ...change }]);
  });

  test("a member without a user row is listed with a null email", async () => {
    const orphan = await app.join({ id: crypto.randomUUID() }, admin.tenantId);
    expect(await membersAs(admin)).toContainEqual(
      expect.objectContaining({ userId: orphan.id, email: null }),
    );
  });

  test("a TenantAdmin cannot cancel an invitation of another tenant", async () => {
    await invite(await newMember(foreign, ["TenantAdmin"]), "cross@example.com");
    const pending = await app.invitationsFor("cross@example.com");
    const payload = { invitationId: pending[0]?.["id"] };
    expect(await app.write(cancelInvitation, payload, admin)).toBe(
      "404 tenant_invitation_not_found",
    );
    expect(await app.invitationsFor("cross@example.com")).toEqual(pending);
  });

  test("the invited person signs up over the mailed link and is an Admin member", async () => {
    const email = "invitee-e2e@example.com";
    const payload = { email, role: "Admin" };
    const answer = await stack.http.writeOk(AuthHandlers.inviteCreate, payload, admin);
    expect(answer).toMatchObject({ email });
    const token = app.mailsTo(email)[0]?.text?.match(/token=([a-zA-Z0-9_-]+)/)?.[1];
    expect(token).toBeDefined();

    const accepted = await stack.http.raw("POST", "/api/auth/invite-signup-complete", {
      token,
      email,
      name: "Invited Admin",
      password: "StrongValidPassword123!",
    });
    expect(accepted.status).toBe(200);
    const { user }: { user: { id: string } } = await accepted.json();

    const invited: SessionUser = { id: user.id, tenantId: admin.tenantId, roles: ["Admin"] };
    expect(await rolesOf(invited)).toEqual(["Admin"]);
    const team = await stack.http.queryOk<{
      rows: readonly { email: string; status: string }[];
    }>(TenantQueries.teamList, {}, admin);
    const statuses = team.rows.filter((row) => row.email === email).map((row) => row.status);
    expect(statuses).toEqual(["active"]);
    expect(await membersAs(invited)).toContainEqual(expect.objectContaining({ userId: user.id }));
  });
});

describe("updateMemberRoles", () => {
  const DPO = "DataProtectionOfficer";
  const setRoles = (payload: object, by = admin) =>
    stack.http.writeOk(updateMemberRoles, payload, by);

  // Without a tenantId in the payload it is the caller's tenant. Roles the caller cannot grant
  // stay on the member: the answer and the row carry the merged list.
  test.each<[string, string[], string[], string[]]>([
    ["TenantAdmin", ["User"], ["Admin"], ["Admin"]],
    ["TenantAdmin", ["Editor"], ["User"], ["User"]],
    ["TenantAdmin", ["TenantAdmin"], ["Admin"], ["Admin"]],
    ["TenantAdmin", ["Member"], ["User"], ["User"]],
    ["TenantAdmin", ["User"], ["Member"], ["Member"]],
    ["TenantAdmin", ["Member"], ["PropertyManager"], ["PropertyManager"]],
    ["Admin", ["Member"], ["PropertyManager"], ["PropertyManager"]],
    ["TenantAdmin", ["Member"], ["Auditor"], ["Auditor"]],
    ["Admin", ["Member", DPO], ["Editor"], ["Editor", DPO]],
    ["SystemAdmin", ["Member", DPO], ["Editor"], ["Editor", DPO]],
    ["TenantAdmin", ["Member", "Billing"], ["Editor"], ["Editor", "Billing"]],
    ["Admin", ["Member", "Auditor"], ["Editor"], ["Editor", "Auditor"]],
    ["TenantAdmin", ["Member", "Auditor"], ["Editor"], ["Editor"]],
  ])("a %s turns %j into %j: %j", async (callerRole, before, roles, after) => {
    const member = await newMember(admin.tenantId, before);
    const { id: userId, tenantId } = member;
    const answer = await setRoles({ userId, roles }, colleagueOf(admin, [callerRole]));
    expect(answer).toMatchObject({ userId, tenantId, roles: after });
    expect(await rolesOf(member)).toEqual(after);
  });

  test.each<[string, string[], string[], string]>([
    ...RESERVED_ROLES.map((role): [string, string[], string[], string] => [
      "TenantAdmin",
      ["User"],
      [role],
      "reserved_membership_role",
    ]),
    ["TenantAdmin", ["User"], ["SuperCustomRole"], "unassignable_membership_role"],
    ["Admin", ["User"], ["TenantAdmin"], "unassignable_membership_role"],
    ["Admin", ["TenantAdmin"], ["Admin"], "unassignable_membership_role"],
    ["Admin", ["Member"], ["Auditor"], "unassignable_membership_role"],
    ["Admin", ["Member"], ["PropertyManager", "TenantAdmin"], "unassignable_membership_role"],
    ["Admin", ["Member"], ["Member", DPO], "unassignable_membership_role"],
  ])("a %s cannot turn %j into %j: %s", async (callerRole, before, roles, reason) => {
    const member = await newMember(admin.tenantId, before);
    const payload = { userId: member.id, tenantId: member.tenantId, roles };
    const caller = colleagueOf(admin, [callerRole]);
    const err = await stack.http.writeErr(updateMemberRoles, payload, caller);
    expect(err).toMatchObject({ httpStatus: 403, code: "access_denied", details: { reason } });
    expect(await rolesOf(member)).toEqual(before);
  });

  test("a TenantAdmin does not reach a member of another tenant", async () => {
    const stranger = await newMember(foreign);
    const payload = { userId: stranger.id, tenantId: foreign, roles: ["Admin"] };
    const outcome = await app.write(updateMemberRoles, payload, admin);
    expect(outcome).toBe("404 membership_not_found");
    expect(await rolesOf(stranger)).toEqual(["User"]);
  });

  test("the last TenantAdmin cannot be demoted", async () => {
    const payload = { userId: admin.id, tenantId: admin.tenantId, roles: ["User"] };
    const err = await stack.http.writeErr(updateMemberRoles, payload, admin);
    expectErrorIncludes(err, "last_tenant_admin");
    expectErrorIncludes(err, "cannot demote the last tenant admin");
    expect(await rolesOf(admin)).toEqual(["TenantAdmin"]);
  });

  test("a SystemAdmin updates roles in any tenant, on the membership's own stream", async () => {
    const stranger = await newMember(foreign);
    const payload = { userId: stranger.id, tenantId: foreign, roles: ["Admin"] };
    expect(await setRoles(payload, TestUsers.systemAdmin)).toMatchObject(payload);
    expect(await rolesOf(stranger)).toEqual(["Admin"]);
    expect((await eventsOfMembership(stranger)).at(-1)).toMatchObject({
      type: "tenant-membership.updated",
      tenantId: foreign,
      createdBy: TestUsers.systemAdmin.id,
    });
  });

  // Prod shape: with an active tenant the Edit-roles form posts only userId and roles.
  test("a SystemAdmin who is TenantAdmin here needs no tenantId", async () => {
    const member = await newMember(admin.tenantId);
    const { id: userId, tenantId } = member;
    const caller = colleagueOf(admin, ["SystemAdmin", "TenantAdmin"]);
    const answer = await setRoles({ userId, roles: ["Admin"] }, caller);
    expect(answer).toMatchObject({ userId, tenantId, roles: ["Admin"] });
    expect(await rolesOf(member)).toEqual(["Admin"]);
  });

  // The JWT always carries a session tenant and `??` does not treat "" as absent.
  test("an empty tenantId is refused, it does not fall back to the session tenant", async () => {
    const member = await newMember(admin.tenantId);
    const payload = { userId: member.id, tenantId: "", roles: ["Admin"] };
    const err = await stack.http.writeErr(updateMemberRoles, payload, operatorIn(admin));
    expectErrorIncludes(err, "validation_error");
    expectErrorIncludes(err, "tenantId");
    expect(await rolesOf(member)).toEqual(["User"]);
  });

  test("revokes the member's sessions and records the change, own tenantId named", async () => {
    const member = await newMember(admin.tenantId);
    for (const user of [member, member, admin]) await app.newSession(user);
    const payload = { userId: member.id, tenantId: admin.tenantId, roles: ["Admin"] };
    expect(await setRoles(payload)).toMatchObject(payload);
    expect(await app.sessionsOf(member)).toEqual(["revoked", "revoked"]);
    expect(await app.sessionsOf(admin)).toEqual(["active"]);
    expect((await eventsOfMembership(member)).at(-1)).toMatchObject({
      type: "tenant-membership.updated",
      tenantId: admin.tenantId,
      payload: { changes: { roles: JSON.stringify(["Admin"]) } },
    });
  });

  test("the system user replaces the full list", async () => {
    const member = await newMember(admin.tenantId, ["Member", DPO]);
    const payload = { userId: member.id, roles: ["Editor"] };
    const system = createSystemUser(admin.tenantId);
    expectSuccess(await stack.dispatcher.write(updateMemberRoles, payload, system));
    expect(await rolesOf(member)).toEqual(["Editor"]);
  });
});

describe("the role options of the form", () => {
  const { memberRoleAvailability } = TenantQueries;
  test.each([
    ["Admin", true],
    ["TenantAdmin", false],
  ])("for a %s, TenantAdmin and Auditor disabled: %p", async (role, disabled) => {
    const { rows } = await stack.http.queryOk<{
      rows: readonly { value: string; disabled: boolean }[];
    }>(memberRoleAvailability, {}, colleagueOf(admin, [role]));
    expect(Object.fromEntries(rows.map((row) => [row.value, row.disabled]))).toEqual({
      User: false,
      Member: false,
      Editor: false,
      Admin: false,
      TenantAdmin: disabled,
      PropertyManager: false,
      Auditor: disabled,
    });
  });

  test("a User is refused", async () => {
    const user = colleagueOf(admin, ["User"]);
    expect(await app.query(memberRoleAvailability, {}, user)).toBe("403 access_denied");
  });
});

describe("addMember reaches across tenants only in the system context", () => {
  const membership = (userId: string, tenantId: TenantId) => ({
    userId,
    tenantId,
    roles: ["User"],
  });

  test.each(["themselves", "another user"])(
    "a SystemAdmin request cannot add %s to a foreign tenant",
    async (whom) => {
      const caller = operatorIn(admin);
      const { id } = whom === "themselves" ? caller : admin;
      const err = await stack.http.writeErr(addMember, membership(id, foreign), caller);
      expect(err.httpStatus).toBe(403);
      expect(await rolesOf({ id, tenantId: foreign })).toBeUndefined();
    },
  );

  test("a SystemAdmin request adds a member to their own tenant", async () => {
    const { id } = await newMember(foreign);
    await stack.http.writeOk(addMember, membership(id, admin.tenantId), operatorIn(admin));
    expect(await rolesOf({ id, tenantId: admin.tenantId })).toEqual(["User"]);
  });

  test("the system context adds a member to any tenant", async () => {
    const system = createSystemUser(admin.tenantId, ["SystemAdmin"]);
    const payload = membership(admin.id, foreign);
    expectSuccess(await stack.dispatcher.write(addMember, payload, system));
    expect(await rolesOf({ id: admin.id, tenantId: foreign })).toEqual(["User"]);
  });
});
