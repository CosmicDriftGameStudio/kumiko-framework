import { describe, expect, test } from "bun:test";
import type { EscapeHatchReporter, EscapeHatchTarget } from "@cosmicdrift/kumiko-types/handlers";
import { SYSTEM_TENANT_ID } from "../../engine/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import type { DbRunner } from "../connection.ts";
import { createTenantDb, createUncheckedSystemDb, SYSTEM_SCOPE_CHECK_BRAND } from "../tenant-db.ts";

function recordingReporter() {
  const calls: Array<{ kind: string; reason: string; target: EscapeHatchTarget | undefined }> = [];
  const report: EscapeHatchReporter = (kind, reason, target) => {
    calls.push({ kind, reason, target });
  };
  return { report, calls };
}

// createUncheckedSystemDb wraps a "system"-mode TenantDb (r.systemScope())
// so a handler must explicitly clear a self-check before using it — none of
// these checks execute a query, so a runner that always throws is enough to
// prove the wrapper never falls through to the DB on a mismatch.
function unusedRunner(): DbRunner {
  return {
    unsafe: async () => {
      throw new Error("unchecked-system-db tests must not reach the DB");
    },
    begin: async () => {
      throw new Error("unchecked-system-db tests must not reach the DB");
    },
  } as DbRunner;
}

const own = testTenantId(1);
const foreign = testTenantId(2);

const buildSystemDb = () =>
  createTenantDb({
    db: unusedRunner(),
    tenantId: own,
    mode: "system",
    reason: "test builds the system-mode source of the unchecked system db",
  });

const buildUnchecked = (report?: EscapeHatchReporter) =>
  createUncheckedSystemDb(buildSystemDb(), undefined, report);

function buildWithOutsideTx(report?: EscapeHatchReporter) {
  const systemDb = buildSystemDb();
  const outsideTxDb = buildSystemDb();
  const unchecked = createUncheckedSystemDb(systemDb, outsideTxDb, report);
  return { systemDb, outsideTxDb, unchecked };
}

describe("createUncheckedSystemDb", () => {
  test("carries the SYSTEM_SCOPE_CHECK_BRAND", () => {
    expect(buildUnchecked()[SYSTEM_SCOPE_CHECK_BRAND]).toBe(true);
  });

  describe("assertTenantMatch", () => {
    test("returns the underlying TenantDb when the tenantId matches", () => {
      const systemDb = buildSystemDb();

      expect(createUncheckedSystemDb(systemDb).assertTenantMatch(own)).toBe(systemDb);
    });

    test("throws AccessDeniedError when the tenantId doesn't match", () => {
      expect(() => buildUnchecked().assertTenantMatch(foreign)).toThrow(/tenant self-check failed/);
    });

    test("does not report — it is a tenant-safe check", () => {
      const { report, calls } = recordingReporter();
      const unchecked = buildUnchecked(report);

      unchecked.assertTenantMatch(own);
      expect(() => unchecked.assertTenantMatch(foreign)).toThrow();
      expect(calls).toEqual([]);
    });
  });

  describe("scopedTo", () => {
    function uncheckedWithUnsafeRawGrant(report?: EscapeHatchReporter) {
      const systemDb = createTenantDb({
        db: unusedRunner(),
        tenantId: own,
        mode: "system",
        reason: "test builds the system-mode source of the unchecked system db",
        grants: {
          unsafeRaw: {
            reason: "test grants unsafeRaw to prove scopedTo drops it",
            grants: ["unsafeRaw"],
          },
        },
      });
      return createUncheckedSystemDb(systemDb, undefined, report);
    }

    test("returns a tenant-mode db for the caller's tenant without reporting", () => {
      const { report, calls } = recordingReporter();
      const scoped = uncheckedWithUnsafeRawGrant(report).scopedTo(own);

      expect(scoped).toMatchObject({ mode: "tenant", tenantId: own });
      expect(calls).toEqual([]);
    });

    test("throws AccessDeniedError for a foreign tenant", () => {
      const unchecked = uncheckedWithUnsafeRawGrant();

      expect(() => unchecked.scopedTo(foreign)).toThrow(AccessDeniedError);
      expect(() => unchecked.scopedTo(foreign)).toThrow(/tenant self-check failed/);
    });

    test("drops the unsafeRaw grant of the source db", () => {
      const scoped = uncheckedWithUnsafeRawGrant().scopedTo(own);

      expect(() => scoped.unsafeRawAllTenants()).toThrow(AccessDeniedError);
    });
  });

  describe("assertRowsTenant", () => {
    test.each([
      ["returns the rows unchanged when every row matches", own, "b"],
      [
        "accepts SYSTEM_TENANT_ID rows as reference data, mirroring tenant-mode readWhere",
        SYSTEM_TENANT_ID,
        "global-default",
      ],
    ])("%s", (_name, secondTenant, secondName) => {
      const rows = [
        { tenantId: own, name: "a" },
        { tenantId: secondTenant, name: secondName },
      ];

      expect(buildUnchecked().assertRowsTenant(rows, "tenantId")).toBe(rows);
    });

    test("throws AccessDeniedError on the first mismatched row instead of filtering", () => {
      const rows = [
        { tenantId: own, name: "a" },
        { tenantId: foreign, name: "b" },
      ];

      expect(() => buildUnchecked().assertRowsTenant(rows, "tenantId")).toThrow(
        /row tenant self-check failed/,
      );
    });

    test("an empty row array trivially passes", () => {
      expect(buildUnchecked().assertRowsTenant([], "tenantId")).toEqual([]);
    });

    test("does not report — it is a tenant-safe check", () => {
      const { report, calls } = recordingReporter();

      buildUnchecked(report).assertRowsTenant([{ tenantId: own, name: "a" }], "tenantId");
      expect(calls).toEqual([]);
    });
  });

  describe("acknowledgeCrossTenant", () => {
    const reason = "user feature is cross-tenant by design";

    test("returns the underlying TenantDb without comparing tenants when given a reason", () => {
      const systemDb = buildSystemDb();

      expect(createUncheckedSystemDb(systemDb).acknowledgeCrossTenant(reason)).toBe(systemDb);
    });

    test.each([
      ["an empty reason", "", /non-empty/],
      ["a placeholder reason", "todo", /placeholder/],
      ["a whitespace-only reason", "   ", /non-empty/],
    ])("throws on %s", (_name, badReason, message) => {
      expect(() => buildUnchecked().acknowledgeCrossTenant(badReason)).toThrow(message);
    });

    test("unsafeRaw throws on a placeholder reason", () => {
      expect(() => buildUnchecked().unsafeRaw("legacy")).toThrow(/placeholder/);
    });

    test("reports acknowledge-cross-tenant once with the reason", () => {
      const { report, calls } = recordingReporter();

      buildUnchecked(report).acknowledgeCrossTenant(reason);
      expect(calls).toEqual([{ kind: "acknowledge-cross-tenant", reason, target: undefined }]);
    });

    test("an empty reason throws and does not report", () => {
      const { report, calls } = recordingReporter();

      expect(() => buildUnchecked(report).acknowledgeCrossTenant("")).toThrow();
      expect(calls).toEqual([]);
    });
  });

  describe("outsideTransaction", () => {
    const noSource = /no outside-transaction database source is configured/;

    describe("assertTenantMatch", () => {
      test("returns the outside-transaction TenantDb, not the in-tx one, on a match", () => {
        const { systemDb, outsideTxDb, unchecked } = buildWithOutsideTx();

        const result = unchecked.outsideTransaction.assertTenantMatch(own);
        expect(result).toBe(outsideTxDb);
        expect(result).not.toBe(systemDb);
      });

      test("throws AccessDeniedError when the tenantId doesn't match", () => {
        const { unchecked } = buildWithOutsideTx();

        expect(() => unchecked.outsideTransaction.assertTenantMatch(foreign)).toThrow(
          /outsideTransaction tenant self-check failed/,
        );
      });

      test("throws when no outside-transaction db was configured, even for a matching id", () => {
        expect(() => buildUnchecked().outsideTransaction.assertTenantMatch(own)).toThrow(noSource);
      });
    });

    describe("acknowledgeCrossTenant", () => {
      const reason = "durability write is cross-tenant by design";

      test("returns the outside-transaction TenantDb without comparing tenants", () => {
        const { systemDb, outsideTxDb, unchecked } = buildWithOutsideTx();

        const result = unchecked.outsideTransaction.acknowledgeCrossTenant(reason);
        expect(result).toBe(outsideTxDb);
        expect(result).not.toBe(systemDb);
      });

      test("throws on an empty reason", () => {
        const { unchecked } = buildWithOutsideTx();

        expect(() => unchecked.outsideTransaction.acknowledgeCrossTenant("")).toThrow(/non-empty/);
      });

      test("throws when no outside-transaction db was configured, even with a valid reason", () => {
        expect(() =>
          buildUnchecked().outsideTransaction.acknowledgeCrossTenant("valid reason"),
        ).toThrow(noSource);
      });

      test("reports acknowledge-cross-tenant once with the reason", () => {
        const { report, calls } = recordingReporter();

        buildWithOutsideTx(report).unchecked.outsideTransaction.acknowledgeCrossTenant(reason);
        expect(calls).toEqual([{ kind: "acknowledge-cross-tenant", reason, target: undefined }]);
      });
    });
  });
});

describe("createTenantDb in system mode", () => {
  test("refuses a placeholder reason at construction", () => {
    expect(() =>
      createTenantDb({ db: unusedRunner(), tenantId: own, mode: "system", reason: "todo" }),
    ).toThrow(/placeholder/);
    expect(() =>
      createTenantDb({ db: unusedRunner(), tenantId: own, mode: "system", reason: "Legacy." }),
    ).toThrow(/placeholder/);
  });
});
