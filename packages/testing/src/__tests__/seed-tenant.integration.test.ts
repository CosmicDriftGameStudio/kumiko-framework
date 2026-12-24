import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { verifyPassword } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { TenantQueries, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedTenant, setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { tenantChannel } from "@cosmicdrift/kumiko-framework/engine";
import { SSE_BROADCAST_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import type { SeedPart } from "../index";
import { drainEventConsumers, type TestStack } from "../stack/index.ts";
import { membershipRoles, NOTE_CREATE, NOTE_LIST, noteFeature } from "./seeded-app";

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAppTestStack([noteFeature]);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("seedTenant (light)", () => {
  test("two tenants get distinct ids, keys and users and stay isolated", async () => {
    const first = await seedTenant(stack);
    const second = await seedTenant(stack);

    expect(first.id).not.toBe(second.id);
    expect(first.key).not.toBe(second.key);
    expect(first.admin.id).not.toBe(second.admin.id);
    expect(first.admin.email).not.toBe(second.admin.email);
    expect(first.admin.session).toEqual({
      id: first.admin.id,
      tenantId: first.id,
      roles: ["TenantAdmin"],
    });

    await first.api.writeOk(NOTE_CREATE, { title: "only in first" });

    expect(await first.api.queryOk<string[]>(NOTE_LIST, {})).toEqual(["only in first"]);
    expect(await second.api.queryOk<string[]>(NOTE_LIST, {})).toEqual([]);
  });

  test("a supplied name is the display name; the key stays unique", async () => {
    const first = await seedTenant(stack, { name: "meine firma 1" });
    const second = await seedTenant(stack, { name: "meine firma 1" });

    expect(first.name).toBe("meine firma 1");
    expect(second.name).toBe("meine firma 1");
    expect(first.key).not.toBe(second.key);
    expect(first.id).not.toBe(second.id);
  });

  test("users: 2 seeds two distinct Member users who act inside the tenant", async () => {
    const tenant = await seedTenant(stack, { users: 2 });

    const session = { tenantId: tenant.id, roles: ["Member"] };
    expect(tenant.members).toMatchObject([{ session }, { session }]);
    expect(tenant.members[0]?.id).not.toBe(tenant.members[1]?.id);

    await tenant.apiAs(tenant.members[0]!).writeOk(NOTE_CREATE, { title: "from member" });
    expect(await tenant.api.queryOk<string[]>(NOTE_LIST, {})).toEqual(["from member"]);
  });

  test("addUser: roles decide access, default is Member, {tenantId} fills the email", async () => {
    const tenant = await seedTenant(stack);

    const reviewer = await tenant.addUser(["Reviewer"]);
    const outsider = await tenant.addUser(["Nobody"]);

    expect(reviewer.session.roles).toEqual(["Reviewer"]);
    await tenant.apiAs(reviewer).writeOk(NOTE_CREATE, { title: "reviewed" });
    const denied = await tenant.apiAs(outsider).writeErr(NOTE_CREATE, { title: "nope" });
    expect(denied.code).toBe("access_denied");
    const member = await tenant.addUser(undefined, { email: "member-{tenantId}@example.test" });
    expect(member.session.roles).toEqual(["Member"]);
    expect(member.email).toBe(`member-${tenant.id}@example.test`);
  });

  test("with-parts run in order after the users exist and see the seeded tenant", async () => {
    const order: string[] = [];
    const first: SeedPart = async ({ tenant }) => {
      order.push(`first:${tenant.members.length}`);
      await tenant.api.writeOk(NOTE_CREATE, { title: "from part 1" });
    };
    const second: SeedPart = async ({ tenant }) => {
      order.push("second");
      await tenant.api.writeOk(NOTE_CREATE, { title: "from part 2" });
    };

    const tenant = await seedTenant(stack, { users: 1, with: [first, second] });

    expect(order).toEqual(["first:1", "second"]);
    expect(await tenant.api.queryOk<string[]>(NOTE_LIST, {})).toEqual([
      "from part 1",
      "from part 2",
    ]);
  });

  test("events.sse gets the tenant's writes until unsubscribeSse frees the client", async () => {
    const tenant = await seedTenant(stack);
    const channel = tenantChannel(tenant.id);
    async function broadcastTypesOfNewNote(title: string) {
      const { id } = await tenant.api.writeOk<{ id: string }>(NOTE_CREATE, { title });
      await drainEventConsumers(stack, [SSE_BROADCAST_CONSUMER_NAME]);
      return stack.events.sse.filter((event) => event.data["id"] === id).map(({ type }) => type);
    }
    expect(stack.sseBroker.getClientCount(channel)).toBe(1);
    expect(await broadcastTypesOfNewNote("subscribed")).toEqual(["note.created"]);

    tenant.unsubscribeSse();

    expect(stack.sseBroker.getClientCount(channel)).toBe(0);
    expect(await broadcastTypesOfNewNote("after unsubscribe")).toEqual([]);
  });

  test("light seeding writes no tenant, user or membership rows", async () => {
    const tenant = await seedTenant(stack);

    expect(await fetchOne(stack.db, tenantTable, { id: tenant.id })).toBeUndefined();
    expect(await fetchOne(stack.db, userTable, { id: tenant.admin.id })).toBeUndefined();
    expect(await membershipRoles(stack.db, { tenantId: tenant.id })).toStrictEqual([]);
  });
});

describe("seedTenant (persist)", () => {
  test("writes tenant, verified user and membership rows through the dispatcher", async () => {
    const tenant = await seedTenant(stack, { persist: true, name: "persisted gmbh", users: 1 });

    expect(await fetchOne(stack.db, tenantTable, { id: tenant.id })).toMatchObject({
      key: tenant.key,
      name: "persisted gmbh",
    });

    const userRow = await fetchOne<{ passwordHash: string }>(stack.db, userTable, {
      id: tenant.admin.id,
    });
    expect(userRow).toMatchObject({ email: tenant.admin.email, emailVerified: true });
    expect(await verifyPassword(userRow?.passwordHash ?? "", tenant.admin.password)).toBe(true);
    expect(await verifyPassword(userRow?.passwordHash ?? "", "wrong-password")).toBe(false);

    for (const [user, roles] of [
      [tenant.admin, ["TenantAdmin"]],
      [tenant.members[0]!, ["Member"]],
    ] as const) {
      const where = { userId: user.id, tenantId: tenant.id };
      expect(await membershipRoles(stack.db, where)).toEqual([roles]);
    }
  });

  test("the returned session and api work against the persisted tenant", async () => {
    const tenant = await seedTenant(stack, { persist: true });

    await tenant.api.writeOk(NOTE_CREATE, { title: "persisted note" });

    expect(await tenant.api.queryOk<string[]>(NOTE_LIST, {})).toEqual(["persisted note"]);
    expect(tenant.admin.session.id).toBe(tenant.admin.id);
  });

  test("addUser(['SystemAdmin']) persists a global SystemAdmin who joins as Member", async () => {
    const tenant = await seedTenant(stack, { persist: true });

    const systemAdmin = await tenant.addUser([ROLES.SystemAdmin]);

    expect(systemAdmin.session.roles).toEqual([ROLES.SystemAdmin, ROLES.Member]);
    const userRow = await fetchOne<{ roles: unknown }>(stack.db, userTable, { id: systemAdmin.id });
    expect(parseRoles(userRow?.roles)).toEqual([ROLES.SystemAdmin]);
    expect(
      await membershipRoles(stack.db, { userId: systemAdmin.id, tenantId: tenant.id }),
    ).toEqual([[ROLES.Member]]);
    await tenant.apiAs(systemAdmin).queryOk(TenantQueries.list, {});
    expect((await tenant.api.queryErr(TenantQueries.list, {})).code).toBe("access_denied");
  });

  test("seeding two persisted tenants concurrently does not collide", async () => {
    const [left, right] = await Promise.all([
      seedTenant(stack, { persist: true, users: 1 }),
      seedTenant(stack, { persist: true, users: 1 }),
    ]);

    expect(left.id).not.toBe(right.id);
    expect(left.admin.email).not.toBe(right.admin.email);
    for (const { id, key } of [left, right]) {
      expect(await fetchOne(stack.db, tenantTable, { id })).toMatchObject({ key });
    }
  });

  test("fails with the handler name when the tenant feature is not mounted", async () => {
    const bare = await setupAppTestStack([noteFeature], { includeBundled: false });
    try {
      await expect(seedTenant(bare, { persist: true })).rejects.toThrow(/tenant:write:create/);
    } finally {
      await bare.cleanup();
    }
  });
});
