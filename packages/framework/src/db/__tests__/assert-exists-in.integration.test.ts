// assertExistsIn stands in for a foreign key: a handler that gets null writes the reference, so it
// must never answer null for a row of another tenant.

import { beforeEach, describe, expect, test } from "bun:test";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import { NotFoundError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { assertExistsIn } from "../assert-exists-in.ts";
import { dbStage, labelTable, TENANT_LAYERS, tenantDbOf } from "./db-stage.ts";

const { admin, otherTenant } = TestUsers;
const { tenantId } = admin;
const orders = labelTable("store_ax_orders");
const OWN = "11111111-1111-4111-8111-1111110000a1";
const FOREIGN = "22222222-2222-4222-8222-2222220000b2";
const MISSING = "99999999-9999-4999-8999-999999990000";
const FOUND = null;
const NOT_FOUND = expect.any(NotFoundError);

describe.each(TENANT_LAYERS)("$layer", ({ applicationRole }) => {
  const stage = dbStage({ applicationRole, tables: [orders] });
  beforeEach(() =>
    seedRows(stage.db, orders, [
      { id: OWN, tenantId, label: "own" },
      { id: FOREIGN, tenantId: otherTenant.tenantId, label: "foreign" },
    ]),
  );

  test.each([
    ["an own row", OWN, FOUND],
    ["a missing row", MISSING, NOT_FOUND],
    ["the row of another tenant", FOREIGN, NOT_FOUND],
  ])("%s, by TenantDb and by explicit tenantId", async (_case, value, outcome) => {
    const byTenantDb = tenantDbOf(stage.db, admin);
    const reference = { field: "id", value };
    expect(await assertExistsIn(byTenantDb, orders, reference)).toEqual(outcome);
    // `stage.db` itself sees every tenant, so only the tenantId option narrows here.
    expect(await assertExistsIn(stage.db, orders, { ...reference, tenantId })).toEqual(outcome);
  });

  test("a further condition must hold as well", async () => {
    const own = { field: "id", value: OWN, tenantId };
    const labelled = (label: string) =>
      assertExistsIn(stage.db, orders, { ...own, where: { label } });
    expect(await labelled("own")).toBeNull();
    expect(await labelled("nope")).toBeInstanceOf(NotFoundError);
  });

  test("the error carries the given entity name", async () => {
    const reference = { field: "id", value: MISSING, tenantId, entityName: "Bestellung" };
    const missing = await assertExistsIn(stage.db, orders, reference);
    expect(missing?.message).toContain("Bestellung");
  });
});
