// The database handles a handler gets for its own tenant, for a foreign one (tenants.writeTarget)
// and as a system-scoped feature (systemDb).
import { describe, expect, test } from "bun:test";
import { sharedWidgetTable } from "@cosmicdrift/kumiko-testing/helpers";
import type { HandlerContext, SessionUser, TenantId } from "../../engine/index.ts";
import { FrameworkReasons } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { pipelineStage, widgetExecutor } from "./pipeline-stage.ts";

const stage = pipelineStage();

const { systemAdmin } = TestUsers;
const tenantAdmin = createTestUser({ roles: ["TenantAdmin"] });
const ownTenantId = testTenantId(1);
const foreignTenantId = testTenantId(2);

describe("tenants.writeTarget", () => {
  function targetOf({ tenants }: HandlerContext, tenantId: TenantId) {
    if (!tenants.writeTarget) throw new Error("ctx.tenants.writeTarget missing");
    return tenants.writeTarget(tenantId);
  }
  const putIn =
    (tenantId: TenantId, name: string) => async (ctx: HandlerContext, user: SessionUser) => {
      const { db, streamTenantId } = targetOf(ctx, tenantId);
      const created = await widgetExecutor.create({ name }, user, db, { streamTenantId });
      return created.isSuccess ? { streamTenantId: streamTenantId ?? null } : created;
    };

  test("a TenantAdmin is denied for a foreign tenant and nothing is written", async () => {
    const response = await stage.attempt(putIn(foreignTenantId, "sneak"), tenantAdmin);
    expect((await response.json()).error).toMatchObject({
      code: "access_denied",
      details: { reason: FrameworkReasons.tenantOverrideRequiresSystemAdmin },
    });
    expect(await stage.rows(eventsTable)).toEqual([]);
    expect(await stage.widgetNames()).toEqual([]);
  });

  test.each([
    ["a SystemAdmin writes into a foreign stream", systemAdmin, foreignTenantId, foreignTenantId],
    ["the own tenant needs neither privilege nor override", tenantAdmin, ownTenantId, null],
  ])("%s, as the acting user", async (_case, user, tenantId, streamTenantId) => {
    expect(await stage.inHandler(putIn(tenantId, "note"), user)).toEqual({ streamTenantId });
    expect(await stage.rows(eventsTable)).toMatchObject([{ tenantId, createdBy: user.id }]);
    expect(await stage.rows(sharedWidgetTable)).toMatchObject([{ tenantId }]);
  });

  test("the foreign db is tenant mode bound to the target and only sees its rows", async () => {
    await stage.inHandler(putIn(ownTenantId, "own-row"), systemAdmin);
    await stage.inHandler(putIn(foreignTenantId, "foreign-row"), systemAdmin);
    const seen = await stage.inHandler(async (ctx) => {
      const { db } = targetOf(ctx, foreignTenantId);
      const rows = await db.selectMany<{ name: string }>(sharedWidgetTable);
      return { mode: db.mode, tenantId: db.tenantId, names: rows.map(({ name }) => name) };
    }, systemAdmin);
    expect(seen).toEqual({ mode: "tenant", tenantId: foreignTenantId, names: ["foreign-row"] });
  });

  test("query handlers are not offered one", async () => {
    const offered = stage.inQuery(async ({ tenants }) => tenants.writeTarget !== undefined);
    expect(await offered).toBe(false);
  });
});

describe("systemDb", () => {
  // `!==` on the field does not trap the guarding proxy; `?.` could not tell a missing handle
  // from a working, unfiltered one.
  const handles = async ({ db, systemDb }: HandlerContext, { tenantId }: SessionUser) => {
    const works = (read: () => TenantId | undefined) => {
      try {
        return read() === tenantId;
      } catch {
        return "throws";
      }
    };
    return {
      db: works(() => db.tenantId),
      outsideTransactionPresent: db.outsideTransaction !== undefined,
      outsideTransaction: works(() => db.outsideTransaction?.tenantId),
      systemDb: systemDb && {
        matched: systemDb.assertTenantMatch(tenantId).tenantId === tenantId,
        outsideMatched:
          systemDb.outsideTransaction.assertTenantMatch(tenantId).tenantId === tenantId,
      },
    };
  };

  test("a system-scoped handler gets it, while ctx.db fails closed in both forms", async () => {
    expect(await stage.system.inQuery(handles)).toEqual({
      db: "throws",
      outsideTransactionPresent: true,
      outsideTransaction: "throws",
      systemDb: { matched: true, outsideMatched: true },
    });
  });

  test("any other handler does not, and ctx.db works in both forms", async () => {
    expect(await stage.inQuery(handles)).toEqual({
      db: true,
      outsideTransactionPresent: true,
      outsideTransaction: true,
    });
  });
});
