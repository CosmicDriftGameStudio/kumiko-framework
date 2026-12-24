// With acrossMemberships one list spans every administration of the person, each row naming its
// tenant; nothing of third tenants or other people.

import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { InAppHandlers, InAppQueries } from "../constants.ts";
import { inAppSuite } from "./in-app-stage.ts";

const { stack, deliver, inbox, titlesOf, rowOf, markRead, readState } = inAppSuite({
  acrossMemberships: true,
});

const unreadCount = async (user: SessionUser) =>
  (await stack.http.queryOk<{ count: number }>(InAppQueries.unreadCount, {}, user)).count;

/** Anna belongs to two of three tenants, Bert to the first; each message lies in one of them. */
async function annaAndBert() {
  const first = await storedTenant(stack, "First Admin");
  const second = await storedTenant(stack, "Second Admin");
  const third = await storedTenant(stack, "Third Admin");
  const anna = { ...userOfNewTenant(["User"]), tenantId: first };
  const bert = colleagueOf(anna, ["User"]);
  for (const { id, tenantId } of [anna, { ...anna, tenantId: second }, bert]) {
    await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["User"] });
  }
  await deliver(anna, "From first", { idempotencyKey: "key-first" });
  await deliver({ ...anna, tenantId: second }, "From second", { idempotencyKey: "key-second" });
  await deliver({ ...anna, tenantId: third }, "From third");
  await deliver(bert, "For Bert");
  return { anna, bert, first, second, third };
}

describe("channel-in-app across memberships", () => {
  test("lists the messages of the person's own tenants, each naming its tenant", async () => {
    const { anna, bert, first, second } = await annaAndBert();
    const { rows, total } = await inbox(anna);
    expect(rows).toMatchObject([
      { title: "From second", tenantId: second, tenantName: "Second Admin" },
      { title: "From first", tenantId: first, tenantName: "First Admin" },
    ]);
    expect(total).toBe(2);
    expect(await unreadCount(anna)).toBe(2);
    expect(await titlesOf(bert)).toEqual(["For Bert"]);
  });

  test("the read state by key answers for the caller's tenant only", async () => {
    const { anna } = await annaAndBert();
    const seen = await readState(colleagueOf(anna, ["SystemAdmin"]), ["key-first", "key-second"]);
    expect(seen.rows).toEqual([{ key: "key-first", readAt: null }]);
  });

  test("mark-read and mark-all-read reach both tenants but not foreign messages", async () => {
    const { anna, bert, third } = await annaAndBert();
    await markRead(anna, (await rowOf(anna, "From second")).id);
    expect(await unreadCount(anna)).toBe(1);

    const { id } = await rowOf(bert, "For Bert");
    expect((await stack.http.write(InAppHandlers.markRead, { id }, anna)).status).toBe(404);

    await stack.http.writeOk(InAppHandlers.markAllRead, {}, anna);
    expect(await unreadCount(anna)).toBe(0);
    expect(await unreadCount(bert)).toBe(1);
    await seedTenantMembership(stack.db, { userId: anna.id, tenantId: third, roles: ["User"] });
    expect(await titlesOf(anna, { unreadOnly: true })).toEqual(["From third"]);
  });
});
