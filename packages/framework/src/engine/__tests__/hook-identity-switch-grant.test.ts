import { describe, expect, mock, test } from "bun:test";
import { createTestStoredEvent } from "@cosmicdrift/kumiko-testing/helpers";
import type { ActiveMembershipResult } from "@cosmicdrift/kumiko-types/handlers";
import type { PostSaveHookFn, SaveContext } from "@cosmicdrift/kumiko-types/hooks";
import { AccessDeniedError, FrameworkReasons } from "../../errors/index.ts";
import {
  createGatedIdentitySwitch,
  type QueryAsFn,
  type ResolveActiveMembershipFn,
  systemIdentitySwitchDenied,
} from "../../pipeline/system-identity-switch.ts";
import { createEntity, createRegistry, createSystemUser, defineFeature } from "../index.ts";
import type { TenantId } from "../types/identifiers.ts";

import { stubHandlerContextWith } from "./handler-context-stub.ts";

// r.hook({ allOf }, ...) must get the same identity-switch gate as the handler-keyed path.

const TENANT = "00000000-0000-4000-8000-00000000cd01" as TenantId;
const systemUser = createSystemUser(TENANT);
const HANDLER = 'handler "test:write:thing:create"';
const SYSTEM_GRANT = {
  reason: "test: allOf hook needs SYSTEM",
  grants: ["systemIdentity"] as const,
};
const DENIED = { reason: FrameworkReasons.systemIdentitySwitchDenied };

const dummySaveContext: SaveContext = {
  kind: "save",
  event: createTestStoredEvent(),
  id: "thing-1" as SaveContext["id"],
  data: {},
  changes: {},
  previous: {},
  isNew: true,
};

type GatedContext = {
  dispatch: { queryAs: QueryAsFn };
  auth: { resolveActiveMembership: ResolveActiveMembershipFn };
};

// `handlerGrant` simulates the handler's OWN grant (escapeHatch or systemScope).
function handlerDispatch(handlerGrant: boolean, queryAs: QueryAsFn = mock(async () => "ok")) {
  return createGatedIdentitySwitch(HANDLER, undefined, handlerGrant, {
    queryAs,
    writeAs: async () => ({ isSuccess: true as const, data: null }),
  });
}

async function runAllOfHook(
  handlerCtx: object,
  call: (ctx: GatedContext) => Promise<unknown>,
  escapeHatch?: typeof SYSTEM_GRANT,
): Promise<{ value?: unknown; error?: unknown }> {
  let outcome: { value?: unknown; error?: unknown } = {};
  const feature = defineFeature("test", (r) => {
    const thing = r.entity(createEntity({ name: "thing", table: "things", fields: {} }));
    const hookFn: PostSaveHookFn = async (_result, ctx) => {
      try {
        outcome = { value: await call(ctx as unknown as GatedContext) };
      } catch (error) {
        outcome = { error };
      }
    };
    r.hook({
      type: "postSave",
      target: { allOf: thing },
      handler: hookFn,
      ...(escapeHatch && { escapeHatch }),
    });
  });

  const hooks = createRegistry([feature]).getEntityPostSaveHooks("thing");
  expect(hooks).toHaveLength(1);
  await hooks[0]?.(dummySaveContext, stubHandlerContextWith(handlerCtx));
  return outcome;
}

const whoami = (ctx: GatedContext) => ctx.dispatch.queryAs(systemUser, "whoami", {});
const membership = (ctx: GatedContext) => ctx.auth.resolveActiveMembership("user-1", TENANT);

describe("r.hook({ allOf }, ...) identity-switch gate", () => {
  test("hook WITHOUT escapeHatch does not inherit the handler's SYSTEM grant", async () => {
    const ungatedQueryAs = mock(async () => "ok");
    const handlerCtx = { dispatch: handlerDispatch(true, ungatedQueryAs as QueryAsFn) };

    const { error } = await runAllOfHook(handlerCtx, whoami);

    expect(error).toBeInstanceOf(AccessDeniedError);
    expect(ungatedQueryAs).not.toHaveBeenCalled();
  });

  test("hook WITH escapeHatch reaches SYSTEM even when the handler's grant was false", async () => {
    const ungatedQueryAs = mock(async () => "ok");
    const handlerCtx = { dispatch: handlerDispatch(false, ungatedQueryAs as QueryAsFn) };

    const { value } = await runAllOfHook(handlerCtx, whoami, SYSTEM_GRANT);

    expect(value).toBe("ok");
    expect(ungatedQueryAs).toHaveBeenCalledWith(systemUser, "whoami", {});
  });

  test("an empty escapeHatch reason throws at registration", () => {
    expect(() => {
      defineFeature("test", (r) => {
        const thing = r.entity(createEntity({ name: "thing", table: "things", fields: {} }));
        r.hook({
          type: "postSave",
          target: { allOf: thing },
          handler: async () => undefined,
          escapeHatch: { reason: "", grants: ["systemIdentity"] },
        });
      });
    }).toThrow(/non-empty/);
  });

  test("hook WITHOUT escapeHatch does not inherit resolveActiveMembership", async () => {
    const activeResult: ActiveMembershipResult = {
      kind: "active",
      membership: { tenantId: TENANT, roles: [] },
    };
    const ungated = mock(async () => activeResult);
    const handlerCtx = {
      dispatch: handlerDispatch(true),
      auth: { resolveActiveMembership: ungated as ResolveActiveMembershipFn },
    };

    const { error } = await runAllOfHook(handlerCtx, membership);

    expect(error).toBeInstanceOf(AccessDeniedError);
    expect((error as AccessDeniedError).details).toEqual(DENIED);
    expect(ungated).not.toHaveBeenCalled();
  });

  test("hook WITH escapeHatch does not re-grant a denied resolveActiveMembership", async () => {
    const handlerCtx = {
      dispatch: handlerDispatch(false),
      auth: {
        resolveActiveMembership: (async () => {
          throw systemIdentitySwitchDenied(HANDLER);
        }) as ResolveActiveMembershipFn,
      },
    };

    const { error } = await runAllOfHook(handlerCtx, membership, SYSTEM_GRANT);

    expect(error).toBeInstanceOf(AccessDeniedError);
    expect((error as AccessDeniedError).details).toEqual(DENIED);
  });
});
