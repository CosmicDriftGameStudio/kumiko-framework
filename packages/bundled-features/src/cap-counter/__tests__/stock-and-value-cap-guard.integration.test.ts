import { describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createEntityExecutor,
  createSystemConfig,
  defineFeature,
  type SessionUser,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { probeWriteHandler, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { capCounterEntity } from "../entity.ts";
import { createStockCapGuard, type StockCapGuard } from "../stock-cap-guard.ts";
import { createValueCapGuard } from "../value-cap-guard.ts";
import { withCapEnforcement } from "../with-cap-enforcement.ts";
import { capStackForSuite, PERIOD } from "./cap-stage.ts";

// The counted stock is the cap-counter table itself: any tenant-owned entity would do.
const { executor, table } = createEntityExecutor(capCounterEntity);
const ITEM = { capName: "item" };
const itemOf = (user: SessionUser) => ({
  ...ITEM,
  tenantId: user.tenantId,
  value: 0,
  periodStart: PERIOD,
});

type StockCaps = { maxItems: number };
const stockSpec = (code: string) => ({
  table,
  limit: (caps: StockCaps) => caps.maxItems,
  where: ITEM,
  code,
  i18nKey: "cap.stock-exceeded",
  field: "capName",
});

function createItem(name: string, guard: StockCapGuard<StockCaps>, code: string, delayMs = 0) {
  const handler: WriteHandlerDef = {
    name,
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      await Bun.sleep(delayMs);
      return executor.create(itemOf(event.user), event.user, ctx.db);
    },
  };
  return guard.withStockCap(handler, stockSpec(code));
}

const limitTwo = createStockCapGuard(async () => ({ maxItems: 2 }));
const limitOne = createStockCapGuard(async () => ({ maxItems: 1 }));
const LIMIT_KEY = "stock:config:max-items";
const limitFromConfig = createStockCapGuard(async (_db, { config }) => {
  const configured = await config?.(LIMIT_KEY);
  return { maxItems: typeof configured === "number" ? configured : 0 };
});
// Without the advisory lock both parallel requests count 0 inside this window and both insert.
const RACE_WINDOW_MS = 150;

const stockFeature = defineFeature("stock", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      maxItems: createSystemConfig("number", {
        default: 1,
        write: access.systemAdmin,
        read: access.systemAdmin,
      }),
    },
  });
  r.writeHandler(createItem("create", limitTwo, "stock_cap_exceeded"));
  r.writeHandler(createItem("import", limitTwo, "import_stock_cap_exceeded"));
  r.writeHandler(createItem("create-slowly", limitOne, "slow_cap_exceeded", RACE_WINDOW_MS));
  r.writeHandler(createItem("create-configured", limitFromConfig, "stock_cap_exceeded"));
});

type ValueCaps = { readonly maxRetentionDays: number };
const { withValueCap } = createValueCapGuard<ValueCaps>(async () => ({ maxRetentionDays: 30 }));
const retentionSpec = {
  field: "retentionDays",
  max: (caps: ValueCaps) => caps.maxRetentionDays,
  code: "retention_over_cap",
  i18nKey: "cap.retention-over",
} as const;
const retention = z.object({ retentionDays: z.number().optional() });
const update = z.object({ id: z.string(), version: z.number(), changes: retention });
const saved = async () => ({ saved: true });

const retentionFeature = defineFeature("retention", (r) => {
  r.writeHandler(withValueCap(probeWriteHandler("save", retention, saved), retentionSpec));
  r.writeHandler(withValueCap(probeWriteHandler("update", update, saved), retentionSpec));
  const counted = withCapEnforcement(probeWriteHandler("save-counted", retention, saved), () => ({
    capName: "retention-saves",
    periodStartIso: PERIOD,
    limit: 2,
    profile: "hardSlot",
    notify: () => undefined,
  }));
  r.writeHandler(withValueCap(counted, retentionSpec));
});

const { stack, counter } = capStackForSuite(() => ({
  features: [createConfigFeature(), stockFeature, retentionFeature],
  extraContext: ({ registry }) => {
    const resolver = createConfigResolver();
    return {
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
    };
  },
}));

const tenantDbOf = ({ tenantId }: SessionUser) => createTenantDb({ db: stack.db, tenantId });
const itemCount = (user: SessionUser) => tenantDbOf(user).count(table, ITEM);
async function seedItems(user: SessionUser, count: number) {
  for (let i = 0; i < count; i++) {
    expect(await executor.create(itemOf(user), user, tenantDbOf(user))).toMatchObject({
      isSuccess: true,
    });
  }
}

describe("checkStockCap tenant scoping", () => {
  test("spec.where cannot redirect the count to another tenant", async () => {
    const other = userOfNewTenant();
    await seedItems(other, 5);
    const spec = { ...stockSpec("over"), where: { ...ITEM, tenantId: other.tenantId } };
    expect(await limitOne.checkStockCap(tenantDbOf(userOfNewTenant()), spec)).toBeNull();
  });
  test("still enforces the cap for the caller's own tenant", async () => {
    const user = userOfNewTenant();
    await seedItems(user, 2);
    expect(await limitOne.checkStockCap(tenantDbOf(user), stockSpec("over"))).not.toBeNull();
  });
});

// The callers are plain TenantAdmins and no handler declares an escapeHatch.
describe("withStockCap over HTTP", () => {
  test("a tenant at its cap gets the failure", async () => {
    const user = userOfNewTenant();
    await stack.http.writeOk("stock:write:create", {}, user);
    await stack.http.writeOk("stock:write:create", {}, user);
    expect(await stack.http.writeErr("stock:write:create", {}, user)).toMatchObject({
      httpStatus: 422,
      i18nKey: "cap.stock-exceeded",
      details: { reason: "stock_cap_exceeded", current: 2, limit: 2 },
    });
  });
  test("a full tenant leaves another tenant's stock free", async () => {
    const [full, other] = [userOfNewTenant(), userOfNewTenant()];
    await stack.http.writeOk("stock:write:create", {}, full);
    await stack.http.writeOk("stock:write:create", {}, full);
    const created = await stack.http.writeOk("stock:write:create", {}, other);
    expect(created["data"]).toMatchObject(ITEM);
    expect(await itemCount(other)).toBe(1);
  });
  test("handlers capping the same rows under different codes serialize", async () => {
    const user = userOfNewTenant();
    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        stack.http.write(index % 2 === 0 ? "stock:write:create" : "stock:write:import", {}, user),
      ),
    );
    expect(responses.filter((response) => response.status === 200)).toHaveLength(2);
    expect(await itemCount(user)).toBe(2);
  });
  test("two parallel writes at limit 1: one succeeds, the other gets the cap failure", async () => {
    const user = userOfNewTenant();
    const responses = await Promise.all(
      [1, 2].map(() => stack.http.write("stock:write:create-slowly", {}, user)),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([200, 422]);
    const rejected = responses.find((response) => response.status === 422);
    expect(await rejected?.text()).toContain("slow_cap_exceeded");
    expect(await itemCount(user)).toBe(1);
  });
  test("sequential writes at limit 1: the second is rejected", async () => {
    const user = userOfNewTenant();
    await stack.http.writeOk("stock:write:create-slowly", {}, user);
    expect(await stack.http.writeErr("stock:write:create-slowly", {}, user)).toMatchObject({
      httpStatus: 422,
      details: { reason: "slow_cap_exceeded", current: 1, limit: 1 },
    });
    expect(await itemCount(user)).toBe(1);
  });
  test("raising the config value behind the limit lets the next write through", async () => {
    const user = userOfNewTenant();
    await stack.http.writeOk("stock:write:create-configured", {}, user);
    const blocked = await stack.http.writeErr("stock:write:create-configured", {}, user);
    expect(blocked.details).toMatchObject({ current: 1, limit: 1 });
    const raised = { key: LIMIT_KEY, value: 2, scope: "system" };
    await stack.http.writeOk(ConfigHandlers.set, raised, TestUsers.systemAdmin);
    await stack.http.writeOk("stock:write:create-configured", {}, user);
  });
});

describe("withValueCap over HTTP", () => {
  test("a value over the tier max is rejected with field, value and bound", async () => {
    const save = stack.http.writeErr(
      "retention:write:save",
      { retentionDays: 31 },
      userOfNewTenant(),
    );
    expect(await save).toMatchObject({
      httpStatus: 422,
      i18nKey: "cap.retention-over",
      details: { reason: "retention_over_cap", field: "retentionDays", value: 31, max: 30 },
    });
  });
  test("a value within the max and an absent value pass", async () => {
    await stack.http.writeOk("retention:write:save", { retentionDays: 30 }, userOfNewTenant());
    await stack.http.writeOk("retention:write:save", {}, userOfNewTenant());
  });
  test("the edited field of an update payload is checked under changes", async () => {
    const user = userOfNewTenant();
    const changing = (retentionDays: number) => ({
      id: "11111111-1111-4111-8111-111111111111",
      version: 1,
      changes: { retentionDays },
    });
    await stack.http.writeOk("retention:write:update", changing(10), user);
    const error = await stack.http.writeErr("retention:write:update", changing(99), user);
    expect(error.details).toMatchObject({ reason: "retention_over_cap", value: 99 });
  });
  test("around withCapEnforcement a rejected value uses no quota, which still ends", async () => {
    const user = userOfNewTenant();
    const save = "retention:write:save-counted";
    await stack.http.writeOk(save, { retentionDays: 10 }, user);
    const overMax = await stack.http.writeErr(save, { retentionDays: 31 }, user);
    expect(overMax.details).toMatchObject({ reason: "retention_over_cap" });
    expect(await counter(user, "retention-saves")).toBe(1);
    await stack.http.writeOk(save, { retentionDays: 10 }, user);
    const capped = await stack.http.writeErr(save, { retentionDays: 10 }, user);
    expect(capped.code).toBe("cap_exceeded");
  });
});
