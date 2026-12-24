import { describe, expect, test } from "bun:test";
import type { EscapeHatchDeclaration } from "@cosmicdrift/kumiko-types/handlers";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { AccessDeniedError, FrameworkReasons, InternalError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import type { DbRunner } from "../connection.ts";
import * as dbIndex from "../index.ts";
import { asRawClient } from "../query.ts";
import { unscopedRunnerOf } from "../row-level-security-scope.ts";
import { buildEntityTable } from "../table-builder.ts";
import { brandWritable } from "../table-introspection.ts";
import {
  acknowledgeConventionCrossTenant,
  type CreateTenantDbOptions,
  createTenantDb,
  unsafeRawForDeclaredStep,
  withUnsafeRawGrant,
} from "../tenant-db.ts";
import { tenantDbRunner } from "../tenant-db-runner.ts";
import { recordingReporter, requiredText, unusedRunner } from "./unit-stage.ts";
import { unscopedRunner } from "./unscoped-runner.ts";

const tenantId = testTenantId(1);
const REASON = "operator scan across every tenant";
const HANDLER_REASON = "handler declared unsafeRaw";

type Grants = CreateTenantDbOptions["grants"];

const rawGrant = (reason: string): EscapeHatchDeclaration<"unsafeRaw"> => ({
  reason,
  grants: ["unsafeRaw"],
});
const tenantDb = (grants?: Grants): TenantDb =>
  createTenantDb({ db: unusedRunner, tenantId, grants });
const grantedDb = (grants?: Grants) => tenantDb({ unsafeRaw: rawGrant(HANDLER_REASON), ...grants });

describe("the raw runner is no part of the public surface", () => {
  test("TenantDb has no .raw", () => {
    // @ts-expect-error TenantDb no longer exposes `raw`.
    expect(tenantDb().raw).toBeUndefined();
  });

  test("a rewrapped TenantDb is a compile error, and its raw access throws", () => {
    const tdb = tenantDb();
    // @ts-expect-error TenantDb is already tenant-scoped; createTenantDb only takes a DbRunner.
    const rewrapped = createTenantDb({ db: tdb, tenantId });
    expect(() => asRawClient(tenantDbRunner(rewrapped))).toThrow(
      /asRawClient: received a tenant-scoped TenantDb/,
    );
  });

  test("createTenantDb without a tenant throws instead of binding tenant_id to NULL", () => {
    // @ts-expect-error tenantId is required; untyped callers can still pass undefined.
    expect(() => createTenantDb({ db: unusedRunner, tenantId: undefined })).toThrow(InternalError);
  });

  test("db/index.ts exports neither the grant nor the cross-tenant rebind", () => {
    expect(Object.keys(dbIndex)).not.toContain("withUnsafeRawGrant");
    expect("acknowledgeConventionCrossTenant" in dbIndex).toBe(false);
  });
});

describe("tenantDbRunner", () => {
  test("returns the bound runner, wrapped in the TenantDb's own scope", () => {
    const runner = tenantDbRunner(tenantDb());
    expect(runner).not.toBe(unusedRunner);
    expect(unscopedRunnerOf(runner)).toBe(unusedRunner);
  });
});

describe("a holder createTenantDb did not build", () => {
  test.each<[string, (holder: TenantDb) => unknown]>([
    ["tenantDbRunner", tenantDbRunner],
    ["unsafeRawForDeclaredStep", (holder) => unsafeRawForDeclaredStep(holder, REASON)],
    [
      "acknowledgeConventionCrossTenant",
      (holder) => acknowledgeConventionCrossTenant(holder, REASON),
    ],
  ])("%s throws InternalError, without reading a property of a guard Proxy", (_name, access) => {
    const handBuilt = { tenantId, mode: "tenant" } as unknown as TenantDb;
    expect(() => access(handBuilt)).toThrow(InternalError);

    let getTrapFired = false;
    const guardProxy = new Proxy(handBuilt, {
      get() {
        getTrapFired = true;
        throw new Error("systemScope guard: property access denied");
      },
    });
    expect(() => access(guardProxy)).toThrow(InternalError);
    expect(getTrapFired).toBe(false);
  });
});

describe("reasons", () => {
  test.each([
    ["an empty reason", "", /non-empty explanation/],
    ["a whitespace-only reason", "   ", /non-empty explanation/],
    ["a placeholder", "todo", /placeholder/],
  ])("%s is refused", (_name, reason, message) => {
    expect(() => unsafeRawForDeclaredStep(grantedDb(), reason)).toThrow(message);
    expect(() => acknowledgeConventionCrossTenant(tenantDb(), reason)).toThrow(message);
  });
});

describe("unsafeRawAllTenants and unsafeRawForDeclaredStep", () => {
  test("without a grant both throw AccessDeniedError and report nothing", () => {
    const { report, reports } = recordingReporter();
    const tdb = tenantDb({ report });
    expect(() => tdb.unsafeRawAllTenants()).toThrow(AccessDeniedError);
    expect(() => unsafeRawForDeclaredStep(tdb, REASON)).toThrow(AccessDeniedError);
    expect(reports).toEqual([]);
  });

  test("with a grant unsafeRawAllTenants returns the runner and reports the grant's reason", () => {
    const { report, reports } = recordingReporter();
    expect(unscopedRunner(grantedDb({ report }).unsafeRawAllTenants())).toBe(unusedRunner);
    expect(reports).toEqual([["unsafe-raw", HANDLER_REASON]]);
  });

  test("with a grant a declared step returns the runner and reports its own reason", () => {
    const { report, reports } = recordingReporter();
    const raw = unsafeRawForDeclaredStep(grantedDb({ report }), REASON);
    expect(unscopedRunner(raw)).toBe(unusedRunner);
    expect(reports).toEqual([["unsafe-raw", REASON]]);
  });
});

describe("withUnsafeRawGrant", () => {
  test("rebinding to a grant opens unsafeRaw on the same runner", () => {
    const tdb = tenantDb();
    expect(() => tdb.unsafeRawAllTenants()).toThrow(AccessDeniedError);

    const rebound = withUnsafeRawGrant(tdb, rawGrant("narrower hook grant"));
    expect(rebound).not.toBe(tdb);
    expect(unscopedRunner(rebound.unsafeRawAllTenants())).toBe(unusedRunner);
    expect(unscopedRunnerOf(tenantDbRunner(rebound))).toBe(unusedRunner);
  });

  test("a declared step still resolves after a rebind", () => {
    const rebound = withUnsafeRawGrant(grantedDb(), rawGrant("rebind grant"));
    expect(unscopedRunner(unsafeRawForDeclaredStep(rebound, REASON))).toBe(unusedRunner);
  });

  test("rebinding to undefined closes unsafeRaw, even if the original had a grant", () => {
    const tdb = grantedDb();
    expect(unscopedRunner(tdb.unsafeRawAllTenants())).toBe(unusedRunner);
    const rebound = withUnsafeRawGrant(tdb, undefined);
    expect(() => rebound.unsafeRawAllTenants()).toThrow(AccessDeniedError);
  });

  test("passes an object createTenantDb did not build through unchanged", () => {
    const notATenantDb = { some: "stub" };
    expect(withUnsafeRawGrant(notATenantDb, rawGrant("x"))).toBe(notATenantDb);
  });
});

describe("acknowledgeConventionCrossTenant", () => {
  test("returns a system-mode TenantDb of the same tenant and reports once", () => {
    const { report, reports } = recordingReporter();
    const acknowledged = acknowledgeConventionCrossTenant(tenantDb({ report }), REASON);
    expect(acknowledged.mode).toBe("system");
    expect(acknowledged.tenantId).toBe(tenantId);
    expect(reports).toEqual([["acknowledge-cross-tenant", REASON]]);
  });

  test.each([
    ["directly", tenantDb()],
    ["after withUnsafeRawGrant", withUnsafeRawGrant(tenantDb(), rawGrant("unrelated grant"))],
  ])("%s it resolves to the original runner", (_name, tdb) => {
    const acknowledged = acknowledgeConventionCrossTenant(tdb, REASON);
    expect(acknowledged.mode).toBe("system");
    expect(unscopedRunnerOf(tenantDbRunner(acknowledged))).toBe(unusedRunner);
  });
});

describe("the memberReadOnly grant denies raw access despite a declared escapeHatch", () => {
  const regrant = (tdb: TenantDb) => withUnsafeRawGrant(tdb, rawGrant("hook re-grant"));

  function denialOf(run: () => unknown): unknown {
    try {
      run();
    } catch (error) {
      return error;
    }
    return "no throw";
  }

  test.each<[string, (tdb: TenantDb) => unknown]>([
    ["unsafeRawAllTenants", (tdb) => tdb.unsafeRawAllTenants()],
    ["a declared step", (tdb) => unsafeRawForDeclaredStep(tdb, REASON)],
    ["unsafeRawAllTenants after a re-grant", (tdb) => regrant(tdb).unsafeRawAllTenants()],
    ["a declared step after a re-grant", (tdb) => unsafeRawForDeclaredStep(regrant(tdb), REASON)],
    [
      "unsafeRawAllTenants after a cross-tenant acknowledge",
      (tdb) => acknowledgeConventionCrossTenant(tdb, REASON).unsafeRawAllTenants(),
    ],
  ])("%s", (_name, access) => {
    const { report, reports } = recordingReporter();
    const denial = denialOf(() => access(grantedDb({ memberReadOnly: true, report })));
    expect(denial).toBeInstanceOf(AccessDeniedError);
    expect(denial).toMatchObject({
      details: { reason: FrameworkReasons.memberResolutionReadOnly },
    });
    expect(reports.filter(([kind]) => kind === "unsafe-raw")).toEqual([]);
  });
});

describe("handles derived from an unsafeRaw runner keep the personal data gate", () => {
  type Callback = (tx: DbRunner) => unknown;
  type Driver = {
    begin: (cb: Callback) => Promise<DbRunner>;
    transaction: (cb: Callback) => Promise<DbRunner>;
    reserve: () => Promise<DbRunner>;
  };

  const denyingGate = (): never => {
    throw new AccessDeniedError({ message: "public_intake_required" });
  };
  const gatedTable = buildEntityTable({ name: "gatedItem", fields: { name: requiredText } });

  // Mirrors the driver surface that hands out derived handles: begin/transaction/
  // beginDistributed take a callback, reserve resolves to a connection.
  function driverWithDerivedHandles(): DbRunner {
    const handle = { unsafe: async () => [] } as unknown as DbRunner;
    return {
      unsafe: async () => [],
      begin: async (cb: Callback) => cb(handle),
      transaction: async (cb: Callback) => cb(handle),
      beginDistributed: async (_name: string, cb: Callback) => cb(handle),
      reserve: async () => handle,
    } as unknown as DbRunner;
  }

  const systemDb = (db: DbRunner, grants?: Grants) =>
    createTenantDb({ db, tenantId, mode: "system", reason: "test compares the modes", grants });

  test.each<[string, (driver: Driver) => Promise<DbRunner>]>([
    ["begin() handle", (driver) => driver.begin(async (tx) => tx)],
    ["transaction() handle", (driver) => driver.transaction(async (tx) => tx)],
    ["reserve() connection", (driver) => driver.reserve()],
  ])("%s", async (_name, derive) => {
    const tdb = systemDb(driverWithDerivedHandles(), {
      unsafeRaw: rawGrant("test: derived handles keep the gate"),
      personalDataGate: denyingGate,
    });
    const derived = await derive(tdb.unsafeRawAllTenants() as unknown as Driver);
    const insert = systemDb(derived).insertOne(brandWritable(gatedTable), { name: "x" });
    await expect(insert).rejects.toThrow(AccessDeniedError);
  });
});
