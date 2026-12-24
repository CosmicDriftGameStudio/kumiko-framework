import { describe, expect, test } from "bun:test";
import * as dbBarrel from "@cosmicdrift/kumiko-framework/db";
import { createSystemDbView } from "@cosmicdrift/kumiko-framework/db";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type {
  EscapeHatchDeclaration,
  EscapeHatchReporter,
} from "@cosmicdrift/kumiko-types/handlers";
import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import type { UncheckedSystemDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { SYSTEM_TENANT_ID } from "../../engine/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import {
  type CreateTenantDbOptions,
  createUncheckedSystemDb,
  SYSTEM_SCOPE_CHECK_BRAND,
  unsafeRawForDeclaredStep,
  withSystemDbUnsafeRawGrant,
} from "../tenant-db.ts";
import { recordingReporter, unusedRunner } from "./unit-stage.ts";
import { unscopedRunner } from "./unscoped-runner.ts";

const own = testTenantId(1);
const foreign = testTenantId(2);
const REASON = "user feature is cross-tenant by design";

type Grants = CreateTenantDbOptions["grants"];

const rawGrant = (reason: string): EscapeHatchDeclaration<"unsafeRaw"> => ({
  reason,
  grants: ["unsafeRaw"],
});
const systemModeDb = (grants?: Grants) =>
  createTenantDb({
    db: unusedRunner,
    tenantId: own,
    mode: "system",
    reason: "test builds the source of a system db",
    grants,
  });
const buildUnchecked = (report?: EscapeHatchReporter) =>
  createUncheckedSystemDb(systemModeDb(), undefined, report);

describe("createUncheckedSystemDb", () => {
  test("carries the SYSTEM_SCOPE_CHECK_BRAND", () => {
    expect(buildUnchecked()[SYSTEM_SCOPE_CHECK_BRAND]).toBe(true);
  });

  test("the tenant-safe checks report nothing", () => {
    const { report, reports } = recordingReporter();
    const unchecked = buildUnchecked(report);

    unchecked.assertTenantMatch(own);
    expect(() => unchecked.assertTenantMatch(foreign)).toThrow(AccessDeniedError);
    unchecked.assertRowsTenant([{ tenantId: own, name: "a" }], "tenantId");
    unchecked.scopedTo(own);
    expect(reports).toEqual([]);
  });

  describe("assertTenantMatch", () => {
    test("returns the underlying TenantDb when the tenantId matches", () => {
      const systemDb = systemModeDb();
      expect(createUncheckedSystemDb(systemDb).assertTenantMatch(own)).toBe(systemDb);
    });

    test("throws when the tenantId doesn't match", () => {
      expect(() => buildUnchecked().assertTenantMatch(foreign)).toThrow(/tenant self-check failed/);
    });
  });

  describe("scopedTo", () => {
    const granted = createUncheckedSystemDb(
      systemModeDb({ unsafeRaw: rawGrant("test grants unsafeRaw to prove scopedTo drops it") }),
    );

    test("returns a tenant-mode db of the caller's tenant without the unsafeRaw grant", () => {
      const scoped = granted.scopedTo(own);
      expect(scoped.mode).toBe("tenant");
      expect(scoped.tenantId).toBe(own);
      expect(() => scoped.unsafeRawAllTenants()).toThrow(AccessDeniedError);
    });

    test("throws AccessDeniedError for a foreign tenant", () => {
      expect(() => granted.scopedTo(foreign)).toThrow(AccessDeniedError);
      expect(() => granted.scopedTo(foreign)).toThrow(/tenant self-check failed/);
    });
  });

  describe("assertRowsTenant", () => {
    test.each<[string, TenantId[]]>([
      ["returns the rows unchanged when every row matches", [own, own]],
      ["accepts SYSTEM_TENANT_ID rows as reference data, like readWhere", [own, SYSTEM_TENANT_ID]],
      ["an empty row array trivially passes", []],
    ])("%s", (_name, tenantIds) => {
      const rows = tenantIds.map((tenantId) => ({ tenantId }));
      expect(buildUnchecked().assertRowsTenant(rows, "tenantId")).toBe(rows);
    });

    test("throws on a mismatched row instead of filtering it", () => {
      const rows = [{ tenantId: own }, { tenantId: foreign }];
      expect(() => buildUnchecked().assertRowsTenant(rows, "tenantId")).toThrow(
        /row tenant self-check failed/,
      );
    });
  });

  describe("acknowledgeCrossTenant", () => {
    test("returns the underlying TenantDb and reports the reason once", () => {
      const { report, reports } = recordingReporter();
      const systemDb = systemModeDb();
      const unchecked = createUncheckedSystemDb(systemDb, undefined, report);
      expect(unchecked.acknowledgeCrossTenant(REASON)).toBe(systemDb);
      expect(reports).toEqual([["acknowledge-cross-tenant", REASON]]);
    });
  });

  describe("unsafeRaw", () => {
    test("returns the bound runner and reports the reason once", () => {
      const { report, reports } = recordingReporter();
      const raw = buildUnchecked(report).unsafeRaw("cleanup job");
      expect(unscopedRunner(raw)).toBe(unusedRunner);
      expect(reports).toEqual([["unsafe-raw", "cleanup job"]]);
    });

    test("unsafeRawForDeclaredStep returns the bound runner and reports once", () => {
      const { report, reports } = recordingReporter();
      const raw = unsafeRawForDeclaredStep(buildUnchecked(report), REASON);
      expect(unscopedRunner(raw)).toBe(unusedRunner);
      expect(reports).toEqual([["unsafe-raw", REASON]]);
    });
  });

  test.each([
    ["an empty reason", "", /non-empty/],
    ["a whitespace-only reason", "   ", /non-empty/],
    ["the placeholder todo", "todo", /placeholder/],
    ["the placeholder legacy", "legacy", /placeholder/],
  ])("%s is refused and not reported", (_name, reason, message) => {
    const { report, reports } = recordingReporter();
    const unchecked = createUncheckedSystemDb(systemModeDb(), systemModeDb(), report);
    expect(() => unchecked.acknowledgeCrossTenant(reason)).toThrow(message);
    expect(() => unchecked.outsideTransaction.acknowledgeCrossTenant(reason)).toThrow(message);
    expect(() => unchecked.unsafeRaw(reason)).toThrow(message);
    expect(reports).toEqual([]);
  });
});

describe("outsideTransaction", () => {
  function buildWithOutsideTx(report?: EscapeHatchReporter) {
    const outsideTxDb = systemModeDb();
    const unchecked = createUncheckedSystemDb(systemModeDb(), outsideTxDb, report);
    return { outsideTxDb, outside: unchecked.outsideTransaction };
  }

  test("assertTenantMatch returns the outside-transaction TenantDb on a match", () => {
    const { outsideTxDb, outside } = buildWithOutsideTx();
    expect(outside.assertTenantMatch(own)).toBe(outsideTxDb);
  });

  test("assertTenantMatch throws when the tenantId doesn't match", () => {
    expect(() => buildWithOutsideTx().outside.assertTenantMatch(foreign)).toThrow(
      /outsideTransaction tenant self-check failed/,
    );
  });

  test("acknowledgeCrossTenant returns the outside-transaction TenantDb and reports once", () => {
    const { report, reports } = recordingReporter();
    const { outsideTxDb, outside } = buildWithOutsideTx(report);
    expect(outside.acknowledgeCrossTenant(REASON)).toBe(outsideTxDb);
    expect(reports).toEqual([["acknowledge-cross-tenant", REASON]]);
  });

  test("without a configured outside-transaction db both throw, even for valid input", () => {
    const noSource = /no outside-transaction database source is configured/;
    const { outsideTransaction } = buildUnchecked();
    expect(() => outsideTransaction.assertTenantMatch(own)).toThrow(noSource);
    expect(() => outsideTransaction.acknowledgeCrossTenant(REASON)).toThrow(noSource);
  });
});

test("createTenantDb refuses a placeholder as the system-mode reason", () => {
  const db = unusedRunner;
  expect(() => createTenantDb({ db, tenantId: own, mode: "system", reason: "todo" })).toThrow(
    /placeholder/,
  );
  expect(() => createTenantDb({ db, tenantId: own, mode: "system", reason: "Legacy." })).toThrow(
    /placeholder/,
  );
});

describe("withSystemDbUnsafeRawGrant", () => {
  test("passes a value createUncheckedSystemDb did not build through unchanged", () => {
    const notBuilt = { unsafeRaw: () => unusedRunner } as unknown as UncheckedSystemDb;
    expect(withSystemDbUnsafeRawGrant(notBuilt, rawGrant("x"), "some hook")).toBe(notBuilt);
  });

  test("without a grant unsafeRaw is denied and the error names the caller", () => {
    const caller = 'postSave hook of feature "x"';
    const gated = withSystemDbUnsafeRawGrant(buildUnchecked(), undefined, caller);
    expect(() => gated.unsafeRaw("a reason")).toThrow(AccessDeniedError);
    expect(() => gated.unsafeRaw("a reason")).toThrow(/postSave hook of feature "x"/);
  });

  test("with a grant unsafeRaw and a declared step resolve to the original runner", () => {
    const reason = "hook reason";
    const gated = withSystemDbUnsafeRawGrant(buildUnchecked(), rawGrant(reason), "hook");
    expect(unscopedRunner(gated.unsafeRaw(reason))).toBe(unusedRunner);
    expect(unscopedRunner(unsafeRawForDeclaredStep(gated, reason))).toBe(unusedRunner);
  });

  test("rebinds do not stack: each reflects only its own grant", () => {
    const systemDb = buildUnchecked();
    const granted = withSystemDbUnsafeRawGrant(systemDb, rawGrant("first"), "hook-1");
    const denied = withSystemDbUnsafeRawGrant(granted, undefined, "hook-2");
    expect(() => denied.unsafeRaw("first")).toThrow(AccessDeniedError);

    const grantedAgain = withSystemDbUnsafeRawGrant(systemDb, rawGrant("third"), "hook-3");
    expect(unscopedRunner(grantedAgain.unsafeRaw("third"))).toBe(unusedRunner);
  });
});

describe("createSystemDbView: unsafeRaw follows the escapeHatch of the source TenantDb", () => {
  const HANDLER_REASON = "handler declared unsafeRaw";

  function viewOf(grants?: Grants) {
    const source = recordingReporter();
    const view = recordingReporter();
    const tenantDb = createTenantDb({
      db: unusedRunner,
      tenantId: own,
      grants: { ...grants, report: source.report },
    });
    return {
      view: createSystemDbView(tenantDb, undefined, view.report),
      sourceReports: source.reports,
      viewReports: view.reports,
    };
  }

  test("the ungated createUncheckedSystemDb is not exported from the db barrel", () => {
    expect("createUncheckedSystemDb" in dbBarrel).toBe(false);
  });

  test("denies without a grant on the source, without reporting on either side", () => {
    const { view, sourceReports, viewReports } = viewOf();
    expect(() => view.unsafeRaw("x")).toThrow(AccessDeniedError);
    expect(() => unsafeRawForDeclaredStep(view, "x")).toThrow(AccessDeniedError);
    expect(sourceReports).toEqual([]);
    expect(viewReports).toEqual([]);
  });

  test("resolves to the source's runner and reports through the source, not the view", () => {
    const { view, sourceReports, viewReports } = viewOf({ unsafeRaw: rawGrant(HANDLER_REASON) });
    expect(unscopedRunner(view.unsafeRaw("x"))).toBe(unusedRunner);
    expect(sourceReports).toEqual([["unsafe-raw", HANDLER_REASON]]);
    expect(viewReports).toEqual([]);
  });

  test("memberReadOnly on the source denies even with an unsafeRaw grant", () => {
    const { view } = viewOf({ unsafeRaw: rawGrant(HANDLER_REASON), memberReadOnly: true });
    expect(() => view.unsafeRaw("x")).toThrow(AccessDeniedError);
    expect(() => view.unsafeRaw("x")).toThrow(/read-only/);
  });

  test("withSystemDbUnsafeRawGrant returns the view unchanged, so a hook gains no rights", () => {
    const { view } = viewOf();
    const rebound = withSystemDbUnsafeRawGrant(view, rawGrant("hook grant"), "some hook");
    expect(rebound).toBe(view);
    expect(() => rebound.unsafeRaw("x")).toThrow(AccessDeniedError);
  });
});
