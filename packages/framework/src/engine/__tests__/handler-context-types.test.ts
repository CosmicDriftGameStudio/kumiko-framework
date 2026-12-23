import { describe, expectTypeOf, test } from "bun:test";
import type {
  EscapeHatchDeclaration,
  EscapeHatchGrant,
  GrantedHandlerContext,
  HandlerContext,
  SystemScopeHandlerContext,
} from "@cosmicdrift/kumiko-types/handlers";
import type {
  CrossTenantReads,
  UncheckedSystemDb,
} from "@cosmicdrift/kumiko-types/tenant-db-types";
import * as z from "zod";
import type { TenantDb } from "../../db/index.ts";
import {
  hasOutsideTransactionDb,
  hasSystemDb,
  requireOutsideTransactionDb,
} from "../../db/tenant-db.ts";
import {
  definePagedQueryHandler,
  defineQueryHandler,
  defineWriteHandler,
} from "../define-handler.ts";

test("dbOutsideTransaction stays optional and hasOutsideTransactionDb narrows it", () => {
  expectTypeOf<HandlerContext["db"]["outsideTransaction"]>().toEqualTypeOf<TenantDb | undefined>();
  const narrow = (ctx: HandlerContext) => {
    if (hasOutsideTransactionDb(ctx)) {
      expectTypeOf(ctx.db.outsideTransaction).toEqualTypeOf<TenantDb>();
    }
  };
  expectTypeOf(narrow).toBeFunction();
  expectTypeOf(requireOutsideTransactionDb).returns.toEqualTypeOf<TenantDb>();
});

const schema = z.object({});
const access = { roles: ["SystemAdmin"] };
const probe = <const TName extends string>(name: TName) => ({ name, schema, access });
const written = async () => ({ isSuccess: true as const, data: {} });
const page = { rows: [], nextCursor: null };

describe("systemScope handler declaration", () => {
  test("SystemScopeHandlerContext makes systemDb non-optional", () => {
    expectTypeOf<SystemScopeHandlerContext["systemDb"]>().toEqualTypeOf<UncheckedSystemDb>();
    expectTypeOf<HandlerContext["systemDb"]>().toEqualTypeOf<UncheckedSystemDb | undefined>();
  });

  test("hasSystemDb narrows HandlerContext", () => {
    const narrow = (ctx: HandlerContext) => {
      if (hasSystemDb(ctx)) {
        expectTypeOf(ctx.systemDb).toEqualTypeOf<UncheckedSystemDb>();
      }
    };
    expectTypeOf(narrow).toBeFunction();
  });

  test("defineWriteHandler types ctx.systemDb by the marker", () => {
    const declared = defineWriteHandler({
      ...probe("probe:declared"),
      systemScope: true,
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.systemDb).toEqualTypeOf<UncheckedSystemDb>();
        return written();
      },
    });
    const undeclared = defineWriteHandler({
      ...probe("probe:undeclared"),
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.systemDb).toEqualTypeOf<UncheckedSystemDb | undefined>();
        return written();
      },
    });
    expectTypeOf(declared.handler).toBeFunction();
    expectTypeOf(undeclared.handler).toBeFunction();
  });

  test("defineQueryHandler types ctx.systemDb by the marker", () => {
    const declared = defineQueryHandler({
      ...probe("probe:declared-query"),
      systemScope: true,
      handler: async (_query, ctx) => {
        expectTypeOf(ctx.systemDb).toEqualTypeOf<UncheckedSystemDb>();
        return {};
      },
    });
    const undeclared = defineQueryHandler({
      ...probe("probe:undeclared-query"),
      handler: async (_query, ctx) => {
        expectTypeOf(ctx.systemDb).toEqualTypeOf<UncheckedSystemDb | undefined>();
        return {};
      },
    });
    expectTypeOf(declared.handler).toBeFunction();
    expectTypeOf(undeclared.handler).toBeFunction();
  });

  test("definePagedQueryHandler types ctx.systemDb by the marker", () => {
    const declared = definePagedQueryHandler({
      ...probe("probe:declared-paged"),
      systemScope: true,
      handler: async (_query, ctx) => {
        expectTypeOf(ctx.systemDb).toEqualTypeOf<UncheckedSystemDb>();
        return page;
      },
    });
    const undeclared = definePagedQueryHandler({
      ...probe("probe:undeclared-paged"),
      handler: async (_query, ctx) => {
        expectTypeOf(ctx.systemDb).toEqualTypeOf<UncheckedSystemDb | undefined>();
        return page;
      },
    });
    expectTypeOf(declared.handler).toBeFunction();
    expectTypeOf(undeclared.handler).toBeFunction();
  });
});

describe("crossTenantReads grant", () => {
  test("a crossTenantReads grant makes ctx.crossTenantReads non-optional", () => {
    const def = defineWriteHandler({
      ...probe("probe:granted"),
      escapeHatch: { reason: "probe", grants: ["crossTenantReads"] },
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads>();
        return written();
      },
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("crossTenantReads next to another grant is still non-optional", () => {
    const def = defineWriteHandler({
      ...probe("probe:granted-mixed"),
      escapeHatch: { reason: "probe", grants: ["systemIdentity", "crossTenantReads"] },
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads>();
        return written();
      },
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("an unsafeRaw grant keeps ctx.crossTenantReads optional", () => {
    const def = defineWriteHandler({
      ...probe("probe:unsafe-raw"),
      escapeHatch: { reason: "probe", grants: ["unsafeRaw"] },
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads | undefined>();
        return written();
      },
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("without escapeHatch ctx.crossTenantReads stays optional", () => {
    const def = defineWriteHandler({
      ...probe("probe:no-hatch"),
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads | undefined>();
        return written();
      },
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("a shared EscapeHatchDeclaration constant keeps the field optional", () => {
    const shared: EscapeHatchDeclaration = { reason: "probe", grants: ["crossTenantReads"] };
    const def = defineWriteHandler({
      ...probe("probe:shared"),
      escapeHatch: shared,
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads | undefined>();
        return written();
      },
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("explicit type arguments keep the field optional", () => {
    const def = defineWriteHandler<"probe:explicit", typeof schema, Record<string, never>>({
      ...probe("probe:explicit"),
      escapeHatch: { reason: "probe", grants: ["crossTenantReads"] },
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads | undefined>();
        return { isSuccess: true as const, data: {} };
      },
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("systemScope plus a crossTenantReads grant types both fields", () => {
    const def = defineWriteHandler({
      ...probe("probe:system-granted"),
      systemScope: true,
      escapeHatch: { reason: "probe", grants: ["crossTenantReads"] },
      handler: async (_event, ctx) => {
        expectTypeOf(ctx.systemDb).toEqualTypeOf<UncheckedSystemDb>();
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads>();
        return written();
      },
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("defineQueryHandler and definePagedQueryHandler type the granted field", () => {
    const query = defineQueryHandler({
      ...probe("probe:granted-query"),
      escapeHatch: { reason: "probe", grants: ["crossTenantReads"] },
      handler: async (_query, ctx) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads>();
        return {};
      },
    });
    const paged = definePagedQueryHandler({
      ...probe("probe:granted-paged"),
      escapeHatch: { reason: "probe", grants: ["crossTenantReads"] },
      handler: async (_query, ctx) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads>();
        return page;
      },
    });
    expectTypeOf(query.handler).toBeFunction();
    expectTypeOf(paged.handler).toBeFunction();
  });

  test("a handler annotated with the plain HandlerContext is still accepted", () => {
    const def = defineWriteHandler({
      ...probe("probe:annotated"),
      escapeHatch: { reason: "probe", grants: ["crossTenantReads"] },
      handler: async (_event, ctx: HandlerContext) => {
        expectTypeOf(ctx.crossTenantReads).toEqualTypeOf<CrossTenantReads | undefined>();
        return written();
      },
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("an unknown grant name is a type error", () => {
    const def = defineWriteHandler({
      ...probe("probe:unknown-grant"),
      // @ts-expect-error unknown grant
      escapeHatch: { reason: "probe", grants: ["crossTenantRead"] },
      handler: written,
    });
    expectTypeOf(def.handler).toBeFunction();
  });

  test("GrantedHandlerContext maps only the crossTenantReads literal", () => {
    expectTypeOf<
      GrantedHandlerContext<HandlerContext, "crossTenantReads">["crossTenantReads"]
    >().toEqualTypeOf<CrossTenantReads>();
    expectTypeOf<
      GrantedHandlerContext<HandlerContext, EscapeHatchGrant>["crossTenantReads"]
    >().toEqualTypeOf<CrossTenantReads | undefined>();
  });
});
