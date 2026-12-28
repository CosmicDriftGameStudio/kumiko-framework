// removeMember and signOutMember: who may do it to whom, and which access ends with it.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  acquireNamespacedAdvisoryLock,
  boolean,
  integer,
  table as pgTable,
  selectMany,
  text,
  transaction,
} from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  defineFeature,
  defineWriteHandler,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite, storedEvents, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { AuditQueries } from "../../audit/web/constants.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import {
  PAT_FEATURE,
  PatHandlers,
  PatQueries,
} from "../../personal-access-tokens/web/constants.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { LAST_TENANT_ADMIN_LOCK_NAMESPACE } from "../last-tenant-admin.ts";
import { tenantTable } from "../schema/tenant.ts";
import { TenantHandlers } from "../web/constants.ts";
import { operatorIn, tenantStage } from "./tenant-suite.ts";

const { removeMember, signOutMember, updateMemberRoles } = TenantHandlers;
const SIGNED_OUT = "tenant:event:member-signed-out";
const tokenScopes = { tokens: { label: "Tokens", read: [PatQueries.mine] } };

const hookCalls: string[] = [];
const membershipProbe = defineFeature("membership-probe", (r) => {
  r.requires({ features: ["tenant"] });
  const target = { allOf: "tenant-membership" } as const;
  r.hook({ type: "postSave", target, handler: async () => void hookCalls.push("save") });
  r.hook({ type: "postDelete", target, handler: async () => void hookCalls.push("delete") });
});

const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    createAuthFoundationFeature(),
    createSessionsFeature(),
    createAuditFeature(),
    createPersonalAccessTokensFeature({ scopes: tokenScopes }),
    membershipProbe,
  ],
}));
const stage = tenantStage(stack);

async function auditEntries(admin: SessionUser) {
  const { rows } = await stack.http.queryOk<{
    rows: readonly { type: string; aggregateId: string; createdBy: string; payload: unknown }[];
  }>(AuditQueries.list, {}, admin);
  return rows.filter((row) => row.type === SIGNED_OUT);
}

describe("refusals leave the membership and the sessions alone", () => {
  // Two admins, so that no refusal is about the last one.
  async function newCast() {
    const admin = await stage.newAdmin();
    const { tenantId } = admin;
    const member = await stage.newMember(tenantId);
    return {
      admin,
      secondAdmin: await stage.newMember(tenantId, ["TenantAdmin"]),
      plainAdmin: await stage.newMember(tenantId, ["Admin"]),
      member,
      memberAsSystemAdmin: { ...member, roles: ["SystemAdmin"] },
      operator: await stage.newMember(tenantId, ["User"], { roles: ["SystemAdmin"] }),
      dataProtectionOfficer: await stage.newMember(tenantId, ["DataProtectionOfficer"]),
      user: await stage.newMember(tenantId),
      foreignMember: await stage.newMember(await stage.newTenant()),
      foreignSystemAdmin: TestUsers.systemAdmin,
    };
  }
  type Cast = keyof Awaited<ReturnType<typeof newCast>>;

  test.each<[string, Cast, Cast, string]>([
    [removeMember, "admin", "foreignMember", "404 membership_not_found"],
    [removeMember, "plainAdmin", "secondAdmin", "403 unassignable_membership_role"],
    [removeMember, "admin", "operator", "403 unassignable_membership_role"],
    [removeMember, "admin", "dataProtectionOfficer", "403 unassignable_membership_role"],
    [removeMember, "admin", "admin", "409 cannot_remove_self"],
    [removeMember, "user", "member", "403 access_denied"],
    // Without a tenantId in the payload.
    [removeMember, "foreignSystemAdmin", "foreignMember", "400 validation_error"],
    [signOutMember, "admin", "foreignMember", "404 membership_not_found"],
    [signOutMember, "plainAdmin", "secondAdmin", "403 unassignable_membership_role"],
    [signOutMember, "admin", "admin", "409 cannot_sign_out_self"],
    [signOutMember, "memberAsSystemAdmin", "member", "409 cannot_sign_out_self"],
    [signOutMember, "user", "member", "403 access_denied"],
  ])("%s by %s on %s: %s", async (handler, caller, target, refusal) => {
    const cast = await newCast();
    await stage.newSession(cast[target]);

    expect(await stage.write(handler, { userId: cast[target].id }, cast[caller])).toBe(refusal);
    expect(await stage.membershipsOf(cast[target])).toHaveLength(1);
    expect(await stage.sessionsOf(cast[target])).toEqual(["active"]);
  });

  test("an admin cannot name another tenant, and its member stays", async () => {
    const { admin, foreignMember } = await newCast();
    const payload = { userId: foreignMember.id, tenantId: foreignMember.tenantId };
    expect(await stage.write(removeMember, payload, admin)).toBe("403 foreign_tenant");
    expect(await stage.membershipsOf(foreignMember)).toHaveLength(1);
  });

  test.each(["TenantAdmin", "SystemAdmin"])(
    "the last TenantAdmin cannot be removed by a %s",
    async (role) => {
      const admin = await stage.newAdmin();
      const { id, tenantId } = await stage.newMember(admin.tenantId, ["Admin"]);
      const err = await stack.http.writeErr(
        removeMember,
        { userId: admin.id, tenantId },
        role === "SystemAdmin" ? TestUsers.systemAdmin : { id, tenantId, roles: [role] },
      );
      expect(err).toMatchObject({
        message: expect.stringContaining("cannot remove the last tenant admin"),
        details: { reason: "last_tenant_admin" },
      });
      expect(await stage.membershipsOf(admin)).toHaveLength(1);
    },
  );
});

// Two admins removing each other at once would both still count two and leave none.
describe("the count of the remaining TenantAdmins waits for a parallel change", () => {
  const pgLocksTable = pgTable("pg_locks", {
    locktype: text("locktype"),
    granted: boolean("granted"),
    classid: integer("classid"),
  });
  const waitForLockWaiter = () =>
    waitFor(async () => {
      const waiting = await selectMany(stack.db, pgLocksTable, {
        locktype: "advisory",
        granted: false,
        classid: LAST_TENANT_ADMIN_LOCK_NAMESPACE,
      });
      expect(waiting).toHaveLength(1);
    });

  test.each<[string, object]>([
    [removeMember, {}],
    [updateMemberRoles, { roles: ["User"] }],
  ])("%s", async (handler, payload) => {
    const admin = await stage.newAdmin();
    const { id: userId } = await stage.newMember(admin.tenantId, ["TenantAdmin"]);
    let pending: Promise<string> | undefined;
    await transaction(stack.db, async (tx) => {
      await acquireNamespacedAdvisoryLock(tx, LAST_TENANT_ADMIN_LOCK_NAMESPACE, admin.tenantId);
      pending = stage.write(handler, { userId, ...payload }, admin);
      await waitForLockWaiter();
    });
    expect(await pending).toBe("200");
  });
});

describe("removeMember", () => {
  const deletionOf = async (membership: Record<string, unknown> | undefined) =>
    (await storedEvents(stack.db, { aggregateId: membership?.["id"] })).at(-1);

  test("an admin removes a member of their own tenant, no tenantId in the payload", async () => {
    const admin = await stage.newAdmin();
    const member = await stage.newMember(admin.tenantId);
    const [membership] = await stage.membershipsOf(member);

    expect(await stage.write(removeMember, { userId: member.id }, admin)).toBe("200");

    expect(await stage.membershipsOf(member)).toEqual([]);
    expect(await deletionOf(membership)).toMatchObject({
      type: "tenant-membership.deleted",
      createdBy: admin.id,
    });
  });

  test("a SystemAdmin removes a TenantAdmin when another one exists", async () => {
    const { tenantId } = await stage.newAdmin();
    const second = await stage.newMember(tenantId, ["TenantAdmin"]);
    const [membership] = await stage.membershipsOf(second);

    const payload = { userId: second.id, tenantId };
    expect(await stage.write(removeMember, payload, TestUsers.systemAdmin)).toBe("200");

    expect(await stage.membershipsOf(second)).toEqual([]);
    // The delete lands in the membership's own stream while the operator stays the actor.
    expect(await deletionOf(membership)).toMatchObject({
      type: "tenant-membership.deleted",
      tenantId,
      createdBy: TestUsers.systemAdmin.id,
    });
  });

  test("revokes the member's tokens of this tenant, those of another tenant stay", async () => {
    const admin = await stage.newAdmin();
    const member = await stage.newMember(admin.tenantId);
    const elsewhere = await stage.join(member, await stage.newTenant());
    for (const user of [member, elsewhere]) await stage.newToken(user);

    expect(await stage.write(removeMember, { userId: member.id }, admin)).toBe("200");

    expect(await stage.tokensOf(member)).toEqual(["revoked"]);
    expect(await stage.tokensOf(elsewhere)).toEqual(["active"]);
    expect(await stage.membershipsOf(member)).toEqual([]);
  });

  // Both answer with their own flat payload, and the membership hooks still have to fire.
  test.each<[string, object, string]>([
    [updateMemberRoles, { roles: ["Admin"] }, "save"],
    [removeMember, {}, "delete"],
  ])("%s answers flat and fires the membership hook", async (handler, change, hook) => {
    const tenantId = await stage.newTenant();
    const { id: userId } = await stage.newMember(tenantId, ["Member"]);
    hookCalls.length = 0;
    const payload = { userId, tenantId, ...change };
    const answer = await stack.http.writeOk(handler, payload, TestUsers.systemAdmin);
    expect(answer).toMatchObject(payload);
    expect(answer).not.toHaveProperty("kind");
    expect(answer).not.toHaveProperty("lifecycle");
    expect(hookCalls).toEqual([hook]);
  });
});

test("disable revokes every member's tokens in the tenant, enable restores none", async () => {
  const tenantId = await stage.newTenant();
  const first = await stage.newMember(tenantId);
  const second = await stage.newMember(tenantId);
  const elsewhere = await stage.join(first, await stage.newTenant());
  for (const user of [first, second, elsewhere]) await stage.newToken(user);
  const tokens = async () => [
    await stage.tokensOf(first),
    await stage.tokensOf(second),
    await stage.tokensOf(elsewhere),
  ];

  for (const handler of [TenantHandlers.disable, TenantHandlers.enable]) {
    expect(await stage.write(handler, { id: tenantId }, operatorIn(first))).toBe("200");
    expect(await tokens()).toEqual([["revoked"], ["revoked"], ["active"]]);
  }
});

describe("signOutMember", () => {
  test("ends the sessions in this tenant, leaves other tenant, tokens and membership", async () => {
    const admin = await stage.newAdmin();
    const member = await stage.newMember(admin.tenantId);
    const elsewhere = await stage.join(member, await stage.newTenant());
    for (const user of [member, member, elsewhere]) await stage.newSession(user);
    for (const user of [member, elsewhere]) await stage.newToken(user);

    expect(await stage.write(signOutMember, { userId: member.id }, admin)).toBe("200");

    expect(await stage.sessionsOf(member)).toEqual(["revoked", "revoked"]);
    expect(await stage.sessionsOf(elsewhere)).toEqual(["active"]);
    expect(await stage.tokensOf(member)).toEqual(["active"]);
    expect(await stage.tokensOf(elsewhere)).toEqual(["active"]);
    expect(await stage.membershipsOf(member)).toHaveLength(1);
  });

  test.each(["TenantAdmin", "SystemAdmin"])(
    "the audit log names the %s as actor and the member as subject",
    async (role) => {
      const admin = await stage.newAdmin();
      const member = await stage.newMember(admin.tenantId);
      await stage.newSession(member);
      const actor = role === "SystemAdmin" ? operatorIn(admin) : admin;

      expect(await stage.write(signOutMember, { userId: member.id }, actor)).toBe("200");

      expect(await stage.sessionsOf(member)).toEqual(["revoked"]);
      expect(await auditEntries(admin)).toMatchObject([
        { aggregateId: member.id, createdBy: actor.id, payload: { userId: member.id } },
      ]);
    },
  );

  test("a foreign tenantId in the payload does not reach another tenant", async () => {
    const member = await stage.newMember(await stage.newTenant());
    const elsewhere = await stage.join(member, await stage.newTenant());
    for (const user of [member, elsewhere]) await stage.newSession(user);

    const payload = { userId: member.id, tenantId: elsewhere.tenantId };
    expect(await stage.write(signOutMember, payload, operatorIn(member))).toBe("200");

    expect(await stage.sessionsOf(member)).toEqual(["revoked"]);
    expect(await stage.sessionsOf(elsewhere)).toEqual(["active"]);
  });

  test("signing the same person out twice succeeds both times", async () => {
    const admin = await stage.newAdmin();
    const member = await stage.newMember(admin.tenantId);
    await stage.newSession(member);
    for (const _attempt of [1, 2]) {
      expect(await stage.write(signOutMember, { userId: member.id }, admin)).toBe("200");
    }
    expect(await auditEntries(admin)).toHaveLength(2);
  });
});

const failingRevoke = (name: string, reason: string, fails: () => boolean) =>
  defineWriteHandler({
    name,
    schema: z.object({ userId: z.string().min(1), tenantId: z.string().optional() }),
    access: { roles: access.privileged },
    description: "Test double that fails on demand.",
    handler: async () =>
      fails()
        ? writeFailure(new UnprocessableError(reason))
        : { isSuccess: true as const, data: {} },
  });

describe("when the session revoke fails or the tier excludes access tokens", () => {
  let sessionsRevokeFails = false;
  let tokensTierEnabled = true;
  // Stands in for the sessions feature: the handler is looked up by its qualified name.
  const switchableSessions = defineFeature("sessions", (r) => {
    const name = "user-session:revoke-all-for-user";
    r.writeHandler(failingRevoke(name, "sessions_unavailable", () => sessionsRevokeFails));
  });
  const mounted = ["config", "user", "tenant", "auth-foundation", "sessions"];
  const switchable = setupTestStackForSuite(() => ({
    effectiveFeatures: () => new Set([...mounted, ...(tokensTierEnabled ? [PAT_FEATURE] : [])]),
    features: [
      ...identityFeatures(),
      createAuthFoundationFeature(),
      switchableSessions,
      createPersonalAccessTokensFeature({ scopes: tokenScopes, toggleable: { default: false } }),
    ],
  }));
  const tier = tenantStage(switchable);

  beforeEach(() => {
    sessionsRevokeFails = false;
    tokensTierEnabled = true;
  });

  test("a failing session revoke fails the removal and the membership stays", async () => {
    const admin = await tier.newAdmin();
    const member = await tier.newMember(admin.tenantId);
    sessionsRevokeFails = true;
    const outcome = await tier.write(removeMember, { userId: member.id }, admin);
    expect(outcome).toBe("422 sessions_unavailable");
    expect(await tier.membershipsOf(member)).toHaveLength(1);
  });

  test("a failing session revoke fails the disable: tenant enabled, token active", async () => {
    const member = await tier.newMember(await tier.newTenant());
    await tier.newToken(member);
    sessionsRevokeFails = true;
    const payload = { id: member.tenantId };
    const outcome = await tier.write(TenantHandlers.disable, payload, operatorIn(member));
    expect(outcome).toBe("422 sessions_unavailable");
    expect(await tier.rowsOf(tenantTable, payload)).toMatchObject([{ isEnabled: true }]);
    expect(await tier.tokensOf(member)).toEqual(["active"]);
  });

  test("a token minted while the tier had the feature is still revoked on removal", async () => {
    const admin = await tier.newAdmin();
    const member = await tier.newMember(admin.tenantId);
    await tier.newToken(member);
    tokensTierEnabled = false;
    const blocked = await switchable.http.writeErr(PatHandlers.revoke, { id: "x" }, admin);
    expect(blocked.code).toBe("feature_disabled");

    expect(await tier.write(removeMember, { userId: member.id }, admin)).toBe("200");

    expect(await tier.tokensOf(member)).toEqual(["revoked"]);
    expect(await tier.membershipsOf(member)).toEqual([]);
  });

  test("the revoke handler is not reachable over HTTP", async () => {
    const admin = await tier.newAdmin();
    const handler = "personal-access-tokens:write:revoke-for-user";
    expect((await switchable.http.write(handler, { userId: admin.id }, admin)).status).toBe(404);
  });
});

describe("without the sessions feature and with a failing token revoke", () => {
  const failingTokens = defineFeature("personal-access-tokens", (r) => {
    r.writeHandler(failingRevoke("revoke-for-user", "tokens_unavailable", () => true));
  });
  const bare = setupTestStackForSuite(() => ({
    features: [
      ...identityFeatures(),
      createAuthFoundationFeature(),
      createAuditFeature(),
      failingTokens,
    ],
  }));
  const bareStage = tenantStage(bare);

  test.each([
    [removeMember, "422 tokens_unavailable"],
    [signOutMember, "422 sessions_not_mounted"],
  ])("%s fails with %s, the membership stays, no audit event", async (handler, refusal) => {
    const admin = await bareStage.newAdmin();
    const member = await bareStage.newMember(admin.tenantId);
    expect(await bareStage.write(handler, { userId: member.id }, admin)).toBe(refusal);
    expect(await bareStage.membershipsOf(member)).toHaveLength(1);
    expect(await storedEvents(bare.db, { type: SIGNED_OUT })).toEqual([]);
  });
});
