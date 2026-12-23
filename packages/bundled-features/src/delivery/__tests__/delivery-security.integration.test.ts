// Who reads what: delivery runs in system scope, so its queries have to keep the tenants apart
// themselves. How the log pages, sorts and names things is in delivery-log.

import { describe, expect, test } from "bun:test";
import {
  access,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  rolesOf,
  seedRows,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { DELIVERY_LOG_SCREEN_ID, DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import { deliverySuite } from "./delivery-stage.ts";

const { stack } = deliverySuite();

type LogRow = { readonly id: string; readonly tenantId: TenantId; readonly error: string | null };
type Page = { readonly rows: readonly LogRow[]; readonly nextCursor: string | null };
const page = (user: SessionUser, query: Record<string, unknown> = { limit: 100 }) =>
  stack.http.queryOk<Page>(DeliveryQueries.log, query, user);

const CONFIRMATION = "waitlist:notify:confirmation";
/** A sent and a failed mail of the platform (an anonymous sign-up), and one mail in each tenant. */
async function attempts() {
  const admin = userOfNewTenant();
  const foreign = userOfNewTenant();
  const attempt = (tenantId: TenantId, changes: Record<string, unknown> = {}) => ({
    id: crypto.randomUUID(),
    tenantId,
    notificationType: "welcome",
    channel: "email",
    status: "sent",
    ...changes,
  });
  const rows = {
    confirmation: attempt(SYSTEM_TENANT_ID, { notificationType: CONFIRMATION }),
    failed: attempt(SYSTEM_TENANT_ID, {
      notificationType: CONFIRMATION,
      status: "failed",
      error: "http_500",
    }),
    own: attempt(admin.tenantId),
    other: attempt(foreign.tenantId),
  };
  await seedRows(stack.db, deliveryAttemptsTable, Object.values(rows));
  return { admin, rows };
}

describe("the delivery log", () => {
  test("handler and screen are open to the same admin roles", () => {
    const admins = [...access.admin];
    expect(rolesOf(stack.registry.getQueryHandler(DeliveryQueries.log)?.access)).toEqual(admins);
    expect(createDeliveryFeature().screens[DELIVERY_LOG_SCREEN_ID]).toMatchObject({
      access: { roles: admins },
    });
  });

  test.each([["TenantAdmin"], ["Admin"]])(
    "a %s reads the rows of the own tenant, neither another's nor the platform's",
    async (role) => {
      const { admin, rows } = await attempts();
      const read = await page(colleagueOf(admin, [role]));
      expect(read.rows).toMatchObject([{ id: rows.own.id, tenantId: admin.tenantId }]);
    },
  );

  test("a plain user is refused", async () => {
    const { admin } = await attempts();
    const user = colleagueOf(admin, ["User"]);
    expect((await stack.http.query(DeliveryQueries.log, {}, user)).status).toBe(403);
  });

  test.each([
    ["browsing a tenant", undefined],
    ["without a tenant of their own", SYSTEM_TENANT_ID],
  ])("a SystemAdmin %s reads all tenants and why a mail failed", async (_title, home) => {
    const { admin, rows } = await attempts();
    const operator = colleagueOf(admin, ["SystemAdmin"]);

    const read = await page({ ...operator, tenantId: home ?? admin.tenantId });

    const { confirmation, failed, own, other } = rows;
    const shown = (id: string) => read.rows.find((row) => row.id === id);
    const platform = { tenantId: SYSTEM_TENANT_ID, type: CONFIRMATION };
    expect(shown(confirmation.id)).toMatchObject({ ...platform, status: "sent" });
    expect(shown(failed.id)).toMatchObject({ ...platform, status: "failed", error: "http_500" });
    expect(shown(own.id)?.tenantId).toBe(own.tenantId);
    expect(shown(other.id)?.tenantId).toBe(other.tenantId);
    expect(read.rows.filter(({ tenantId }) => !tenantId)).toEqual([]);
  });

  test("a SystemAdmin pages through all tenants and meets every row exactly once", async () => {
    const { admin } = await attempts();
    await attempts();
    const operator = colleagueOf(admin, ["SystemAdmin"]);
    const query = { sort: "type", sortDirection: "asc" };
    const all = (await page(operator, { ...query, limit: 100 })).rows.map(({ id }) => id);
    expect(all.length).toBeGreaterThanOrEqual(8);

    const seen: string[] = [];
    let cursor: string | null | undefined;
    while (cursor !== null) {
      const part = await page(operator, { ...query, limit: 3, ...(cursor && { cursor }) });
      seen.push(...part.rows.map(({ id }) => id));
      cursor = part.nextCursor;
      expect(seen.length).toBeLessThanOrEqual(all.length);
    }
    expect(seen).toEqual(all);
  });
});

test("the choices of a person in one tenant are not shown in another", async () => {
  const here = userOfNewTenant(["User"]);
  const there = { ...here, tenantId: userOfNewTenant().tenantId };
  const optOut = (user: SessionUser, channel: string) =>
    stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: "welcome", channel, enabled: false },
      user,
    );
  await optOut(here, "email");
  await optOut(there, "push");

  const choices = async (user: SessionUser) =>
    (await stack.http.queryOk<{ rows: readonly unknown[] }>(DeliveryQueries.preferences, {}, user))
      .rows;
  expect(await choices(here)).toMatchObject([{ channel: "email" }]);
  expect(await choices(there)).toMatchObject([{ channel: "push" }]);
});
