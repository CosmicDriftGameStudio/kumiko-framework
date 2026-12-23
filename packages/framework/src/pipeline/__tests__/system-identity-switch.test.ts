import { describe, expect, mock, test } from "bun:test";
import type {
  EscapeHatchReporter,
  EscapeHatchTarget,
  MemberReader,
} from "@cosmicdrift/kumiko-types/handlers";
import { unscopedRunner } from "../../db/__tests__/unscoped-runner.ts";
import type { DbRunner } from "../../db/connection.ts";
import { createTenantDb, type TenantDb, type TenantDbGrants } from "../../db/tenant-db.ts";
import { createSystemUser, SYSTEM_ROLE, SYSTEM_USER_ID } from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import type { SessionUser } from "../../engine/types/index.ts";

import { AccessDeniedError, FrameworkReasons } from "../../errors/index.ts";
import { attachOutsideTransaction } from "../attach-outside-transaction.ts";
import {
  createGatedIdentitySwitch,
  createGatedMemberReader,
  createGatedProjectionReader,
  type IdentitySwitch,
  isIdentitySwitchAllowed,
  isSystemIdentity,
  type ProjectionReader,
  type WriteAsFn,
  withHookEscapeHatchGrant,
} from "../system-identity-switch.ts";

function recordingReporter(): {
  readonly report: EscapeHatchReporter;
  readonly calls: Array<{ kind: string; reason: string; target: EscapeHatchTarget | undefined }>;
} {
  const calls: Array<{ kind: string; reason: string; target: EscapeHatchTarget | undefined }> = [];
  return {
    report: (kind, reason, target) => {
      calls.push({ kind, reason, target });
    },
    calls,
  };
}

const TENANT = "00000000-0000-4000-8000-00000000ab01" as TenantId;

const normalUser: SessionUser = { id: crypto.randomUUID(), tenantId: TENANT, roles: ["User"] };
const systemUserById: SessionUser = { id: SYSTEM_USER_ID, tenantId: TENANT, roles: ["User"] };
const systemUserByRole: SessionUser = {
  id: crypto.randomUUID(),
  tenantId: TENANT,
  roles: [SYSTEM_ROLE],
};

function makeUngated(): {
  readonly ungated: IdentitySwitch;
  readonly queryAsMock: ReturnType<typeof mock>;
  readonly writeAsMock: ReturnType<typeof mock>;
} {
  const queryAsMock = mock(async (_user: SessionUser, _qn: string, _payload: unknown) => ({
    ok: true,
  }));
  const writeAsMock = mock(async (_user: SessionUser, _qn: string, _payload: unknown) => ({
    isSuccess: true as const,
    data: { ok: true },
  }));
  return {
    ungated: { queryAs: queryAsMock, writeAs: writeAsMock },
    queryAsMock,
    writeAsMock,
  };
}

describe("isSystemIdentity", () => {
  test.each<[string, SessionUser, boolean]>([
    ["SYSTEM_USER_ID alone counts as SYSTEM", systemUserById, true],
    ["SYSTEM_ROLE alone counts as SYSTEM", systemUserByRole, true],
    ["a normal user is not SYSTEM", normalUser, false],
    ["createSystemUser(...) is SYSTEM", createSystemUser(TENANT), true],
  ])("%s", (_label, user, expected) => {
    expect(isSystemIdentity(user)).toBe(expected);
  });
});

const OTHER_TENANT = "00000000-0000-4000-8000-00000000ab02" as TenantId;
const multiRoleCaller: SessionUser = {
  id: crypto.randomUUID(),
  tenantId: TENANT,
  roles: ["User", "Editor"],
  claims: { "teams:teamId": "team-1" },
  sid: "session-1",
};

describe("isIdentitySwitchAllowed", () => {
  test("SYSTEM target requires a grant, even when the caller is SYSTEM itself", () => {
    expect(isIdentitySwitchAllowed(normalUser, systemUserById, false)).toBe(false);
    expect(isIdentitySwitchAllowed(systemUserById, systemUserById, false)).toBe(false);
    expect(isIdentitySwitchAllowed(normalUser, systemUserByRole, true)).toBe(true);
  });

  test("switching to the caller itself is free", () => {
    expect(isIdentitySwitchAllowed(multiRoleCaller, multiRoleCaller, false)).toBe(true);
    expect(isIdentitySwitchAllowed(multiRoleCaller, { ...multiRoleCaller }, false)).toBe(true);
  });

  test("a subset of the caller's roles is free; sid/locale may differ", () => {
    const narrowed: SessionUser = {
      ...multiRoleCaller,
      roles: ["User"],
      claims: { "teams:teamId": "team-1" },
      sid: undefined,
      locale: "de",
    };
    expect(isIdentitySwitchAllowed(multiRoleCaller, narrowed, false)).toBe(true);
    expect(isIdentitySwitchAllowed(multiRoleCaller, { ...multiRoleCaller, roles: [] }, false)).toBe(
      true,
    );
  });

  test("an additional role without a grant is denied", () => {
    const escalated: SessionUser = { ...multiRoleCaller, roles: ["User", "TenantAdmin"] };
    expect(isIdentitySwitchAllowed(multiRoleCaller, escalated, false)).toBe(false);
    expect(isIdentitySwitchAllowed(multiRoleCaller, escalated, true)).toBe(true);
  });

  test("the same id in a foreign tenant without a grant is denied, even with a role subset", () => {
    const foreignTenant: SessionUser = { ...multiRoleCaller, tenantId: OTHER_TENANT, roles: [] };
    expect(isIdentitySwitchAllowed(multiRoleCaller, foreignTenant, false)).toBe(false);
    expect(isIdentitySwitchAllowed(multiRoleCaller, foreignTenant, true)).toBe(true);
  });

  test("a foreign id in the same tenant without a grant is denied, even with a role subset", () => {
    const foreignUser: SessionUser = {
      ...multiRoleCaller,
      id: crypto.randomUUID(),
      roles: ["User"],
    };
    expect(isIdentitySwitchAllowed(multiRoleCaller, foreignUser, false)).toBe(false);
    expect(isIdentitySwitchAllowed(multiRoleCaller, foreignUser, true)).toBe(true);
  });

  test("changed claims or origin without a grant are denied", () => {
    const forgedClaim: SessionUser = { ...multiRoleCaller, claims: { "teams:teamId": "team-2" } };
    const droppedClaims: SessionUser = { ...multiRoleCaller, claims: undefined };
    const extraClaim: SessionUser = {
      ...multiRoleCaller,
      claims: { "teams:teamId": "team-1", "billing:plan": "enterprise" },
    };
    const memberCaller: SessionUser = { ...multiRoleCaller, origin: "member-resolution" };
    const { origin: _origin, ...originStripped } = memberCaller;
    expect(isIdentitySwitchAllowed(multiRoleCaller, forgedClaim, false)).toBe(false);
    expect(isIdentitySwitchAllowed(multiRoleCaller, droppedClaims, false)).toBe(false);
    expect(isIdentitySwitchAllowed(multiRoleCaller, extraClaim, false)).toBe(false);
    expect(isIdentitySwitchAllowed(memberCaller, originStripped, false)).toBe(false);
    expect(isIdentitySwitchAllowed(multiRoleCaller, memberCaller, false)).toBe(false);
  });

  test("structurally equal object and array claims in a different key order are the same identity", () => {
    const nestedCaller: SessionUser = {
      ...multiRoleCaller,
      claims: { "teams:scope": { a: 1, b: { c: [1, 2], d: "x" } }, "teams:ids": ["t1", "t2"] },
    };
    const reordered: SessionUser = {
      ...nestedCaller,
      claims: { "teams:ids": ["t1", "t2"], "teams:scope": { b: { d: "x", c: [1, 2] }, a: 1 } },
    };
    expect(isIdentitySwitchAllowed(nestedCaller, reordered, false)).toBe(true);
  });

  test("nested claim values that differ stay denied", () => {
    const nestedCaller: SessionUser = {
      ...multiRoleCaller,
      claims: { "teams:scope": { a: 1, b: { c: [1, 2] } } },
    };
    const changedLeaf: SessionUser = {
      ...nestedCaller,
      claims: { "teams:scope": { b: { c: [1, 3] }, a: 1 } },
    };
    const reorderedArray: SessionUser = {
      ...nestedCaller,
      claims: { "teams:scope": { b: { c: [2, 1] }, a: 1 } },
    };
    const extraNestedKey: SessionUser = {
      ...nestedCaller,
      claims: { "teams:scope": { a: 1, b: { c: [1, 2] }, e: true } },
    };
    expect(isIdentitySwitchAllowed(nestedCaller, changedLeaf, false)).toBe(false);
    expect(isIdentitySwitchAllowed(nestedCaller, reorderedArray, false)).toBe(false);
    expect(isIdentitySwitchAllowed(nestedCaller, extraNestedKey, false)).toBe(false);
  });

  test("without a known caller only a grant lets a switch through", () => {
    expect(isIdentitySwitchAllowed(undefined, normalUser, false)).toBe(false);
    expect(isIdentitySwitchAllowed(undefined, normalUser, true)).toBe(true);
  });
});

function gatedSwitch(hasGrant: boolean) {
  const mocks = makeUngated();
  const gated = createGatedIdentitySwitch('handler "x"', normalUser, hasGrant, mocks.ungated);
  return { ...mocks, gated };
}

async function deniedErrorOf(call: () => Promise<unknown>): Promise<AccessDeniedError> {
  let caught: unknown;
  try {
    await call();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(AccessDeniedError);
  return caught as AccessDeniedError;
}

const expectDenied = (promise: Promise<unknown>) =>
  expect(promise).rejects.toBeInstanceOf(AccessDeniedError);

describe("createGatedIdentitySwitch", () => {
  test("queryAs to SYSTEM throws AccessDeniedError with the reason code, no asUser/tenantId/payload leak", async () => {
    const { gated } = gatedSwitch(false);

    const error = await deniedErrorOf(() =>
      gated.queryAs(systemUserById, "some:target", { secret: "payload-value" }),
    );

    expect(error.details).toEqual({ reason: FrameworkReasons.systemIdentitySwitchDenied });
    expect(error.message).not.toContain(systemUserById.id);
    expect(error.message).not.toContain(TENANT);
    expect(error.message).not.toContain("payload-value");
  });

  test("writeAs to SYSTEM throws the same way (never falls back to a WriteResult failure)", async () => {
    await expectDenied(gatedSwitch(false).gated.writeAs(systemUserById, "some:target", {}));
  });

  test("allowSystemIdentity=true lets a SYSTEM switch pass through to the ungated pair", async () => {
    const { gated, queryAsMock, writeAsMock } = gatedSwitch(true);

    await gated.queryAs(systemUserById, "q", { a: 1 });
    await gated.writeAs(systemUserById, "w", { b: 2 });

    expect(queryAsMock).toHaveBeenCalledWith(systemUserById, "q", { a: 1 });
    expect(writeAsMock).toHaveBeenCalledWith(systemUserById, "w", { b: 2 });
  });

  test("switching to the caller itself passes through without a grant", async () => {
    const { gated, queryAsMock } = gatedSwitch(false);

    await gated.queryAs(normalUser, "q", {});

    expect(queryAsMock).toHaveBeenCalledWith(normalUser, "q", {});
  });

  test("writeAs to a foreign tenant without a grant throws identity_switch_denied, no id/tenant leak", async () => {
    const { gated, writeAsMock } = gatedSwitch(false);
    const foreignTenantAdmin: SessionUser = {
      id: crypto.randomUUID(),
      tenantId: OTHER_TENANT,
      roles: ["TenantAdmin"],
    };

    const error = await deniedErrorOf(() =>
      gated.writeAs(foreignTenantAdmin, "billing:write:cancel", {}),
    );

    expect(error.details).toEqual({ reason: FrameworkReasons.identitySwitchDenied });
    expect(error.message).not.toContain(foreignTenantAdmin.id);
    expect(error.message).not.toContain(OTHER_TENANT);
    expect(writeAsMock).not.toHaveBeenCalled();
  });

  test("a grant lets a foreign identity through", async () => {
    const { gated, writeAsMock } = gatedSwitch(true);
    const foreignUser: SessionUser = { id: crypto.randomUUID(), tenantId: OTHER_TENANT, roles: [] };

    await gated.writeAs(foreignUser, "w", {});

    expect(writeAsMock).toHaveBeenCalledWith(foreignUser, "w", {});
  });
});

function makeUngatedProjectionReader(): {
  readonly ungated: ProjectionReader;
  readonly mockFn: ReturnType<typeof mock>;
} {
  const mockFn = mock(async (_qn: string, _options?: { readonly unsafeAllTenants?: boolean }) => [
    { ok: true },
  ]);
  return { ungated: mockFn as unknown as ProjectionReader, mockFn };
}

describe("createGatedProjectionReader", () => {
  test("without a grant, unsafeAllTenants: true throws AccessDeniedError and never calls ungated", async () => {
    const { ungated, mockFn } = makeUngatedProjectionReader();
    const gated = createGatedProjectionReader('handler "x"', false, ungated);

    let caught: unknown;
    try {
      await gated("qp:projection:widgets", { unsafeAllTenants: true });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AccessDeniedError);
    const error = caught as AccessDeniedError;
    expect(error.details).toEqual({ reason: FrameworkReasons.unsafeAllTenantsDenied });
    expect(mockFn).not.toHaveBeenCalled();
  });

  test("without the unsafeAllTenants option, calls ungated directly with no report", async () => {
    const { ungated, mockFn } = makeUngatedProjectionReader();
    const { report, calls } = recordingReporter();
    const gated = createGatedProjectionReader('handler "x"', false, ungated, {
      reason: "escapeHatch reason",
      report,
    });

    await gated("qp:projection:widgets");

    expect(mockFn).toHaveBeenCalledWith("qp:projection:widgets", undefined);
    expect(calls).toEqual([]);
  });

  test("with a grant, unsafeAllTenants: true calls ungated and reports exactly once", async () => {
    const { ungated, mockFn } = makeUngatedProjectionReader();
    const { report, calls } = recordingReporter();
    const gated = createGatedProjectionReader('handler "x"', true, ungated, {
      reason: 'r.systemScope() feature "widgets"',
      report,
    });

    await gated("qp:projection:widgets", { unsafeAllTenants: true });

    expect(mockFn).toHaveBeenCalledWith("qp:projection:widgets", { unsafeAllTenants: true });
    expect(calls).toEqual([
      {
        kind: "unsafe-all-tenants",
        reason: 'r.systemScope() feature "widgets"',
        target: undefined,
      },
    ]);
  });
});

type Reporting = Parameters<typeof createGatedIdentitySwitch>[4];

// Mirrors the ctx dispatch-shared.ts's buildHandlerContext hands to a handler with/without a grant.
function handlerContext(hasGrant: boolean, reporting?: Reporting) {
  const mocks = makeUngated();
  const gated = createGatedIdentitySwitch(
    'handler "outer"',
    normalUser,
    hasGrant,
    mocks.ungated,
    reporting,
  );
  return { ...mocks, handlerCtx: { dispatch: { ...gated } } };
}

const systemHatch = (reason: string) => ({ reason, grants: ["systemIdentity"] }) as const;
const rawHatch = (reason: string) => ({ reason, grants: ["unsafeRaw"] }) as const;

const rawDb: DbRunner = {
  unsafe: async () => [],
  begin: async () => {
    throw new Error("begin not used in this test");
  },
} as DbRunner;

describe("withHookEscapeHatchGrant", () => {
  test("hook without escapeHatch does NOT inherit the handler's SYSTEM grant", async () => {
    const { handlerCtx } = handlerContext(true);
    const hookCtx = withHookEscapeHatchGrant(handlerCtx, 'postSave hook of feature "f"', undefined);

    await expectDenied(hookCtx.dispatch.queryAs(systemUserById, "q", {}));
  });

  test("hook WITH escapeHatch is allowed even when the handler's own grant was false", async () => {
    const { handlerCtx, queryAsMock } = handlerContext(false);
    const hookCtx = withHookEscapeHatchGrant(
      handlerCtx,
      'postSave hook of feature "f"',
      systemHatch("test hook needs SYSTEM"),
    );

    await hookCtx.dispatch.queryAs(systemUserById, "q", { a: 1 });
    // Reaches the REAL ungated fn — not the handler's own (still-denying) gate.
    expect(queryAsMock).toHaveBeenCalledWith(systemUserById, "q", { a: 1 });
  });

  test("a hook without escapeHatch may still switch to the handler's own caller", async () => {
    const { handlerCtx, queryAsMock } = handlerContext(false);
    const hookCtx = withHookEscapeHatchGrant(handlerCtx, "hook", undefined);

    await hookCtx.dispatch.queryAs(normalUser, "q", {});
    expect(queryAsMock).toHaveBeenCalledWith(normalUser, "q", {});
  });

  test("a hook without escapeHatch does NOT inherit the handler's grant for a foreign identity", async () => {
    const { handlerCtx, writeAsMock } = handlerContext(true);
    const hookCtx = withHookEscapeHatchGrant(handlerCtx, "hook", undefined);
    const foreignUser: SessionUser = { ...normalUser, tenantId: OTHER_TENANT };

    await expectDenied(hookCtx.dispatch.writeAs(foreignUser, "w", {}));
    expect(writeAsMock).not.toHaveBeenCalled();
  });

  test("the hook gate takes the caller from the dispatcher, never from a spoofed ctx.user", async () => {
    const { handlerCtx, writeAsMock } = handlerContext(false);
    const foreignUser: SessionUser = {
      id: crypto.randomUUID(),
      tenantId: OTHER_TENANT,
      roles: ["Admin"],
    };
    const spoofedCtx = { ...handlerCtx, user: foreignUser };
    const hookCtx = withHookEscapeHatchGrant(spoofedCtx, "hook", undefined);

    await expectDenied(hookCtx.dispatch.writeAs(foreignUser, "w", {}));
    expect(writeAsMock).not.toHaveBeenCalled();
  });

  test("queryAs and writeAs gated for different callers yield no caller — only a grant passes", async () => {
    const { ungated, queryAsMock } = makeUngated();
    const otherCaller: SessionUser = { ...normalUser, id: crypto.randomUUID() };
    const mixedCtx = {
      dispatch: {
        queryAs: createGatedIdentitySwitch('handler "a"', normalUser, false, ungated).queryAs,
        writeAs: createGatedIdentitySwitch('handler "b"', otherCaller, false, ungated).writeAs,
      },
    };
    const hookCtx = withHookEscapeHatchGrant(mixedCtx, "hook", undefined);

    await expectDenied(hookCtx.dispatch.queryAs(normalUser, "q", {}));
    expect(queryAsMock).not.toHaveBeenCalled();
  });

  test("spreading the context ({...ctx}) still resolves back to the ungated pair", async () => {
    const { handlerCtx, queryAsMock } = handlerContext(true);
    const spread = { ...handlerCtx, extra: 1 };

    const hookCtx = withHookEscapeHatchGrant(spread, "hook", systemHatch("needs system"));
    await hookCtx.dispatch.queryAs(systemUserById, "q", {});

    expect(queryAsMock).toHaveBeenCalledWith(systemUserById, "q", {});
  });

  test("a context without dispatch/db is returned unchanged", () => {
    const plainContext = { unrelated: 1 };
    const result = withHookEscapeHatchGrant(plainContext, "hook", {
      reason: "x",
      grants: ["systemIdentity", "unsafeRaw"],
    });
    expect(result).toBe(plainContext);
  });

  test("a deny-stubbed writeAs is not revived through a sibling queryAs's registered ungated pair", async () => {
    // Like a member-resolution ctx: registered gated queryAs next to an unregistered deny-stub writeAs.
    const { handlerCtx, writeAsMock } = handlerContext(true);
    const denyStubWriteAs: WriteAsFn = async () => {
      throw new AccessDeniedError({
        message: "read-only",
        details: { reason: "member_resolution_read_only" },
      });
    };
    const stubbedCtx = {
      dispatch: { queryAs: handlerCtx.dispatch.queryAs, writeAs: denyStubWriteAs },
    };

    const hookCtx = withHookEscapeHatchGrant(
      stubbedCtx,
      "hook",
      systemHatch("test hook needs SYSTEM"),
    );

    await expectDenied(hookCtx.dispatch.writeAs(systemUserById, "w", {}));
    expect(writeAsMock).not.toHaveBeenCalled();
  });

  test("an ungated context not built by the dispatcher bridge fails closed (unit-test stub)", async () => {
    const stubQueryAs = mock(async (_user: SessionUser, _qn: string, _payload: unknown) => "ok");
    const stubContext = { dispatch: { queryAs: stubQueryAs } };

    const hookCtx = withHookEscapeHatchGrant(stubContext, "hook", undefined);
    await expectDenied(hookCtx.dispatch.queryAs(systemUserById, "q", {}));
    await expectDenied(hookCtx.dispatch.queryAs(normalUser, "q", {}));
    const stubWithUser = withHookEscapeHatchGrant(
      { ...stubContext, user: normalUser },
      "hook",
      undefined,
    );
    await expectDenied(stubWithUser.dispatch.queryAs(normalUser, "q", {}));
    expect(stubQueryAs).not.toHaveBeenCalled();

    const allowedHookCtx = withHookEscapeHatchGrant(stubContext, "hook", systemHatch("x"));
    await allowedHookCtx.dispatch.queryAs(systemUserById, "q", {});
    expect(stubQueryAs).toHaveBeenCalledWith(systemUserById, "q", {});
  });

  test("hook re-gates ctx.db.unsafeRaw() independently of the handler's own grant", () => {
    // Simulates buildHandlerContext granting the HANDLER its own unsafeRaw escapeHatch.
    const handlerDb = createTenantDb({
      db: rawDb,
      tenantId: TENANT,
      mode: "tenant",
      grants: { unsafeRaw: rawHatch("handler's own grant") },
    });
    const handlerCtx = { db: handlerDb };

    const without = withHookEscapeHatchGrant(handlerCtx, "hook", undefined) as { db: TenantDb };
    expect(() => without.db.unsafeRawAllTenants()).toThrow(AccessDeniedError);

    const withHatch = withHookEscapeHatchGrant(
      handlerCtx,
      "hook",
      rawHatch("hook's own grant"),
    ) as {
      db: TenantDb;
    };
    expect(unscopedRunner(withHatch.db.unsafeRawAllTenants())).toBe(rawDb);
  });

  test("hook re-gates ctx.db.outsideTransaction.unsafeRaw() together with ctx.db", () => {
    const grants: TenantDbGrants = { unsafeRaw: rawHatch("handler's own grant") };
    const tenantDb = () => createTenantDb({ db: rawDb, tenantId: TENANT, mode: "tenant", grants });
    const handlerCtx = { db: attachOutsideTransaction(tenantDb(), tenantDb()) };

    const without = withHookEscapeHatchGrant(handlerCtx, "hook", undefined);
    expect(() => without.db.outsideTransaction.unsafeRawAllTenants()).toThrow(AccessDeniedError);

    const withHatch = withHookEscapeHatchGrant(handlerCtx, "hook", rawHatch("hook's own grant"));
    expect(unscopedRunner(withHatch.db.outsideTransaction.unsafeRawAllTenants())).toBe(rawDb);
  });

  test("handler-granted queryProjection reader: hook without escapeHatch loses the grant for unsafeAllTenants", async () => {
    const { ungated, mockFn } = makeUngatedProjectionReader();
    const handlerCtx = {
      dispatch: { queryProjection: createGatedProjectionReader('handler "outer"', true, ungated) },
    };

    const hookCtx = withHookEscapeHatchGrant(handlerCtx, "hook", undefined) as {
      dispatch: { queryProjection: ProjectionReader };
    };

    await expectDenied(
      hookCtx.dispatch.queryProjection("qp:projection:widgets", { unsafeAllTenants: true }),
    );
    expect(mockFn).not.toHaveBeenCalled();
  });

  test("hook's own escapeHatch grants queryProjection's unsafeAllTenants and reports with the hook's reason", async () => {
    const { ungated, mockFn } = makeUngatedProjectionReader();
    const { report, calls } = recordingReporter();
    const queryProjection = createGatedProjectionReader('handler "outer"', false, ungated, {
      reason: undefined,
      report,
    });
    const handlerCtx = { dispatch: { queryProjection } };

    const hookCtx = withHookEscapeHatchGrant(
      handlerCtx,
      "hook",
      systemHatch("hook's own grant"),
    ) as { dispatch: { queryProjection: ProjectionReader } };

    await hookCtx.dispatch.queryProjection("qp:projection:widgets", { unsafeAllTenants: true });

    expect(mockFn).toHaveBeenCalledWith("qp:projection:widgets", { unsafeAllTenants: true });
    expect(calls).toEqual([
      { kind: "unsafe-all-tenants", reason: "hook's own grant", target: undefined },
    ]);
  });
});

describe("createGatedIdentitySwitch — escape-hatch reporting", () => {
  const switchReport = (reason: string) => ({
    kind: "identity-switch",
    reason,
    target: { id: systemUserById.id, tenantId: systemUserById.tenantId },
  });

  function reportingSwitch(hasGrant: boolean, reason: string) {
    const { ungated } = makeUngated();
    const { report, calls } = recordingReporter();
    const gated = createGatedIdentitySwitch('handler "x"', normalUser, hasGrant, ungated, {
      reason,
      report,
    });
    return { gated, calls };
  }

  test("granted switch to SYSTEM reports identity-switch once with the target", async () => {
    const { gated, calls } = reportingSwitch(true, 'r.systemScope() feature "widgets"');

    await gated.queryAs(systemUserById, "q", {});

    expect(calls).toEqual([switchReport('r.systemScope() feature "widgets"')]);
  });

  test("self-delegation with a grant reports nothing", async () => {
    const { gated, calls } = reportingSwitch(true, "escapeHatch reason");

    await gated.queryAs(normalUser, "q", {});

    expect(calls).toEqual([]);
  });

  test("a denied switch reports nothing", async () => {
    const { gated, calls } = reportingSwitch(false, "escapeHatch reason");

    await expectDenied(gated.queryAs(systemUserById, "q", {}));

    expect(calls).toEqual([]);
  });

  // Without a handler grant the report fn must stay attached for a hook's own escapeHatch.
  test.each<[string, boolean, string | undefined, string]>([
    ["reports with the HOOK's reason", true, "handler's own grant", "hook's own grant"],
    ["re-gates and reports without a handler grant", false, undefined, "hook reason"],
  ])("hook re-gating via withHookEscapeHatchGrant %s", async (_label, hasGrant, own, hook) => {
    const { report, calls } = recordingReporter();
    const { handlerCtx } = handlerContext(hasGrant, { reason: own, report });

    const hookCtx = withHookEscapeHatchGrant(handlerCtx, "hook", systemHatch(hook));
    await hookCtx.dispatch.queryAs(systemUserById, "q", {});

    expect(calls).toEqual([switchReport(hook)]);
  });

  test("queryAsMember hook re-gates and reports even when the handler itself has no grant", async () => {
    const ungatedReader: MemberReader = mock(async () => ({ ok: true }));
    const { report, calls } = recordingReporter();
    const gatedReader = createGatedMemberReader('handler "outer"', false, ungatedReader, {
      reason: undefined,
      report,
      tenantId: TENANT,
    });
    const handlerCtx = { dispatch: { queryAsMember: gatedReader } };

    const hookCtx = withHookEscapeHatchGrant(handlerCtx, "hook", systemHatch("hook reason")) as {
      dispatch: { queryAsMember: MemberReader };
    };
    await hookCtx.dispatch.queryAsMember(systemUserById.id, "q", {});

    expect(calls).toEqual([
      {
        kind: "identity-switch",
        reason: "hook reason",
        target: { id: systemUserById.id, tenantId: TENANT },
      },
    ]);
  });
});
