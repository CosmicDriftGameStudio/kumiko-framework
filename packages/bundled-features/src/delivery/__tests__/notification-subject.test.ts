import { describe, expect, test } from "bun:test";
import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { loadSubjects, type SubjectRow } from "../notification-subject.ts";

const db: TenantDb = Object.create(null);

const rows: readonly SubjectRow[] = Array.from({ length: 20 }, (_, index) => ({
  tenantId: testTenantId(950),
  targetScreenId: "orders",
  targetEntityId: `order-${index}`,
}));

describe("loadSubjects", () => {
  test("looks targets up at most 8 at a time, and a failing one costs only itself", async () => {
    let running = 0;
    let most = 0;
    const errors: unknown[] = [];

    const subjects = await loadSubjects(
      rows,
      async (target) => {
        running += 1;
        most = Math.max(most, running);
        await Promise.resolve();
        running -= 1;
        if (target.entityId === "order-3") throw new Error("gone");
        return target.entityId;
      },
      () => db,
      (error) => errors.push(error),
    );

    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(8);
    expect(errors).toHaveLength(1);
    expect(subjects.size).toBe(19);
    expect([...subjects.values()]).not.toContain("order-3");
  });
});
