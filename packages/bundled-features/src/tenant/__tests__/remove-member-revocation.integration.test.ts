// removeMember ends the removed member's sessions and access tokens of this tenant before the
// membership goes; a failing revoke keeps the membership. Real HTTP via setupTestStack.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  defineFeature,
  defineWriteHandler,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { expectErrorIncludes, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { configValuesTable } from "../../config/table.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenEntity, apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import {
  PAT_FEATURE,
  PatHandlers,
  PatQueries,
} from "../../personal-access-tokens/web/constants.ts";
import { hashPassword } from "../../shared/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { createTenantFeature } from "../feature.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../invitation-table.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { tenantEntity, tenantTable } from "../schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../seeding.ts";
import { TenantHandlers } from "../web/constants.ts";

const PASSWORD = "pw-revocation-1234"; // gitleaks:allow fake login password for the seeded test user

let sessionsRevokeFails = false;

// Stands in for the sessions feature: the handler is looked up by its qualified name.
const switchableSessionsFeature = defineFeature("sessions", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "user-session:revoke-all-for-user",
      schema: z.object({ userId: z.string(), tenantId: z.string().optional() }),
      access: { roles: access.privileged },
      description: "Test double that fails on demand.",
      handler: async () =>
        sessionsRevokeFails
          ? writeFailure(new UnprocessableError("sessions_unavailable"))
          : { isSuccess: true as const, data: {} },
    }),
  );
});

let stack: TestStack;
let TENANT_A: TenantId;
let TENANT_B: TenantId;
let admin: SessionUser;

type MountedFeature = Parameters<typeof setupTestStack>[0]["features"][number];

// Stands in for the PAT feature's revoke handler under its real qualified name; always fails.
const failingTokenRevokeFeature = defineFeature("personal-access-tokens", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "revoke-for-user",
      schema: z.object({ userId: z.string().min(1) }),
      access: { roles: access.privileged },
      description: "Test double that always fails.",
      handler: async () => writeFailure(new UnprocessableError("tokens_unavailable")),
    }),
  );
});

type EffectiveFeatures = NonNullable<Parameters<typeof setupTestStack>[0]["effectiveFeatures"]>;

function useRevocationStack(
  patFeature: MountedFeature,
  effectiveFeatures?: EffectiveFeatures,
): void {
  beforeAll(async () => {
    stack = await setupTestStack({
      ...(effectiveFeatures && { effectiveFeatures }),
      features: [
        createConfigFeature(),
        createUserFeature(),
        createTenantFeature(),
        createAuthFoundationFeature(),
        switchableSessionsFeature,
        patFeature,
      ],
    });
    await unsafeCreateEntityTable(stack.db, userEntity);
    await unsafeCreateEntityTable(stack.db, tenantEntity);
    await unsafeCreateEntityTable(stack.db, tenantInvitationEntity);
    await unsafeCreateEntityTable(stack.db, apiTokenEntity);
    await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
  });

  afterAll(async () => {
    await stack.cleanup();
  });

  beforeEach(seedRevocationFixture);
}

async function seedRevocationFixture(): Promise<void> {
  sessionsRevokeFails = false;
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    tenantInvitationsTable,
    tenantTable,
    eventsTable,
    apiTokenTable,
  ]);
  await stack.redis.flushNamespace();

  TENANT_A = crypto.randomUUID() as TenantId;
  TENANT_B = crypto.randomUUID() as TenantId;
  await seedTenant(stack.db, { id: TENANT_A, key: `rev-a-${TENANT_A.slice(0, 8)}`, name: "A" });
  await seedTenant(stack.db, { id: TENANT_B, key: `rev-b-${TENANT_B.slice(0, 8)}`, name: "B" });

  const { id: adminId } = await seedUser(stack.db, {
    email: "rev-admin@example.com",
    displayName: "Rev Admin",
    passwordHash: await hashPassword(PASSWORD),
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, {
    userId: adminId,
    tenantId: TENANT_A,
    roles: ["TenantAdmin"],
  });
  admin = { id: adminId, tenantId: TENANT_A, roles: ["TenantAdmin"] };
}

async function seedMemberInBothTenants(): Promise<SessionUser> {
  const { id } = await seedUser(stack.db, {
    email: "rev-member@example.com",
    displayName: "Rev Member",
    passwordHash: await hashPassword(PASSWORD),
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT_A, roles: ["User"] });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT_B, roles: ["User"] });
  return { id, tenantId: TENANT_A, roles: ["User"] };
}

describe("removeMember revokes before it deletes", () => {
  useRevocationStack(
    createPersonalAccessTokensFeature({
      scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
    }),
  );

  test("a failing session revoke fails the removal and the membership stays", async () => {
    const member = await seedMemberInBothTenants();
    sessionsRevokeFails = true;

    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: member.id },
      admin,
    );

    expect(err.httpStatus).toBe(422);
    const rows = await selectMany(stack.db, tenantMembershipsTable, {
      userId: member.id,
      tenantId: TENANT_A,
    });
    expect(rows).toHaveLength(1);
  });

  test("the member's access tokens of this tenant are revoked, those of another tenant stay", async () => {
    const member = await seedMemberInBothTenants();
    for (const tenantId of [TENANT_A, TENANT_B]) {
      await stack.http.writeOk(
        PatHandlers.create,
        { name: "ci", scopes: ["tokens:read"] },
        { ...member, tenantId, signedInAt: Math.floor(Date.now() / 1000) },
      );
    }

    await stack.http.writeOk(TenantHandlers.removeMember, { userId: member.id }, admin);

    const rows = await selectMany<{ tenantId: string; revokedAt: string | null }>(
      stack.db,
      apiTokenTable,
      { userId: member.id },
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.tenantId === TENANT_A)?.revokedAt).not.toBeNull();
    expect(rows.find((row) => row.tenantId === TENANT_B)?.revokedAt).toBeNull();
    const membership = await selectMany(stack.db, tenantMembershipsTable, {
      userId: member.id,
      tenantId: TENANT_A,
    });
    expect(membership).toHaveLength(0);
  });
});

describe("removeMember with a failing access-token revoke", () => {
  useRevocationStack(failingTokenRevokeFeature);

  test("fails the removal and the membership stays", async () => {
    const member = await seedMemberInBothTenants();

    const err = await stack.http.writeErr(
      TenantHandlers.removeMember,
      { userId: member.id },
      admin,
    );

    expect(err.httpStatus).toBe(422);
    const rows = await selectMany(stack.db, tenantMembershipsTable, {
      userId: member.id,
      tenantId: TENANT_A,
    });
    expect(rows).toHaveLength(1);
  });
});

let tokensTierEnabled = true;

describe("removeMember when the tier excludes personal access tokens", () => {
  useRevocationStack(
    createPersonalAccessTokensFeature({
      scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
      toggleable: { default: false },
    }),
    () =>
      new Set([
        "config",
        "user",
        "tenant",
        "auth-foundation",
        "sessions",
        ...(tokensTierEnabled ? [PAT_FEATURE] : []),
      ]),
  );

  beforeEach(() => {
    tokensTierEnabled = true;
  });

  test("removal succeeds and a token minted while the tier had the feature is revoked", async () => {
    const member = await seedMemberInBothTenants();
    await stack.http.writeOk(
      PatHandlers.create,
      { name: "ci", scopes: ["tokens:read"] },
      { ...member, signedInAt: Math.floor(Date.now() / 1000) },
    );
    tokensTierEnabled = false;

    const blocked = await stack.http.write(PatHandlers.revoke, { id: "x" }, admin);
    expect(((await blocked.json()) as { error?: { code?: string } }).error?.code).toBe(
      "feature_disabled",
    );

    await stack.http.writeOk(TenantHandlers.removeMember, { userId: member.id }, admin);

    const rows = await selectMany<{ revokedAt: string | null }>(stack.db, apiTokenTable, {
      userId: member.id,
      tenantId: TENANT_A,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.revokedAt).not.toBeNull();
    const membership = await selectMany(stack.db, tenantMembershipsTable, {
      userId: member.id,
      tenantId: TENANT_A,
    });
    expect(membership).toHaveLength(0);
  });

  test("the revoke handler is not reachable over HTTP", async () => {
    const res = await stack.http.write(
      "personal-access-tokens:write:revoke-for-user",
      { userId: admin.id },
      admin,
    );
    expect(res.status).toBe(404);
  });
});

async function seedSecondMemberInA(): Promise<SessionUser> {
  const { id } = await seedUser(stack.db, {
    email: "rev-second@example.com",
    displayName: "Rev Second",
    passwordHash: await hashPassword(PASSWORD),
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: TENANT_A, roles: ["User"] });
  return { id, tenantId: TENANT_A, roles: ["User"] };
}

function operator(): SessionUser {
  return { id: crypto.randomUUID(), tenantId: TENANT_A, roles: ["SystemAdmin"] };
}

type TokenRow = { tenantId: string; revokedAt: string | null };

describe("disable revokes the tenant's access", () => {
  useRevocationStack(
    createPersonalAccessTokensFeature({
      scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
    }),
  );

  test("tokens of every member in the tenant are revoked, those of another tenant stay, enable restores none", async () => {
    const first = await seedMemberInBothTenants();
    const second = await seedSecondMemberInA();
    for (const actor of [first, second, { ...first, tenantId: TENANT_B }]) {
      await stack.http.writeOk(
        PatHandlers.create,
        { name: "ci", scopes: ["tokens:read"] },
        { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
      );
    }

    await stack.http.writeOk(TenantHandlers.disable, { id: TENANT_A }, operator());

    const afterDisable = await selectMany<TokenRow>(stack.db, apiTokenTable);
    const inA = afterDisable.filter((row) => row.tenantId === TENANT_A);
    const inB = afterDisable.filter((row) => row.tenantId === TENANT_B);
    expect(inA).toHaveLength(2);
    for (const row of inA) expect(row.revokedAt).not.toBeNull();
    expect(inB).toHaveLength(1);
    expect(inB[0]?.revokedAt).toBeNull();

    await stack.http.writeOk(TenantHandlers.enable, { id: TENANT_A }, operator());

    const afterEnable = await selectMany<TokenRow>(stack.db, apiTokenTable);
    for (const row of afterEnable.filter((token) => token.tenantId === TENANT_A)) {
      expect(row.revokedAt).not.toBeNull();
    }
  });

  test("a failing session revoke fails the disable, the tenant stays enabled and no token is revoked", async () => {
    const member = await seedMemberInBothTenants();
    await stack.http.writeOk(
      PatHandlers.create,
      { name: "ci", scopes: ["tokens:read"] },
      { ...member, signedInAt: Math.floor(Date.now() / 1000) },
    );
    sessionsRevokeFails = true;

    const err = await stack.http.writeErr(TenantHandlers.disable, { id: TENANT_A }, operator());

    expect(err.httpStatus).toBe(422);
    expectErrorIncludes(err, "sessions_unavailable");
    const tenants = await selectMany<{ isEnabled: boolean }>(stack.db, tenantTable, {
      id: TENANT_A,
    });
    expect(tenants[0]?.isEnabled).toBe(true);
    const tokens = await selectMany<TokenRow>(stack.db, apiTokenTable);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.revokedAt).toBeNull();
  });
});
