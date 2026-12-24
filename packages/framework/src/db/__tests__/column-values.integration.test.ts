// What a column stores and returns for the values an INSERT hands it, below the executor.

import { expect, test } from "bun:test";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import type { DbRunner } from "@cosmicdrift/kumiko-types/db-connection";
import { createEntity, createNumberField } from "../../engine/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { transaction } from "../query.ts";
import { systemScopedRunner } from "../row-level-security-scope.ts";
import { dbStage, entityStore, plainText } from "./db-stage.ts";

const sampleEntity = createEntity({
  name: "sample",
  fields: {
    label: plainText,
    average: createNumberField({ sortable: true }),
    wholeCount: createNumberField({ integer: true }),
  },
});
const stage = dbStage({ entities: [sampleEntity] });
const samples = entityStore(stage, sampleEntity);

const insert = (db: DbRunner, ...rows: readonly Record<string, unknown>[]) =>
  seedRows(
    db,
    samples.table,
    rows.map((row) => ({ tenantId: testTenantId(1), ...row })),
    { projectionOnly: "column values below the executor are under test" },
  );

test("a number column keeps fractions, an integer one refuses them", async () => {
  await insert(stage.db, { average: 77.02269129478736, wholeCount: 3 });
  expect(await samples.rows()).toMatchObject([{ average: 77.02269129478736, wholeCount: 3 }]);
  // In a transaction of its own, so the failed statement leaves no poisoned pool connection.
  const fractional = transaction(stage.unscopedDb, (tx) =>
    insert(systemScopedRunner(tx, "seeds one row"), { average: 1, wholeCount: 3.5 }),
  );
  await expect(fractional).rejects.toThrow(/invalid input syntax for type integer/);
  expect(await samples.rows()).toHaveLength(1);
});

test("an instant column takes an ISO string and returns a Temporal.Instant", async () => {
  await insert(stage.db, { insertedAt: "2026-01-15T12:00:00Z" });
  const [row] = await samples.rows();
  expect(row?.["insertedAt"]).toBeInstanceOf(Temporal.Instant);
  expect(String(row?.["insertedAt"])).toBe("2026-01-15T12:00:00Z");
});

test("rows inserted without an id both persist, each with an id of its own", async () => {
  await insert(stage.db, { label: "first" }, { label: "second" });
  const rows = await samples.rows();
  expect(rows.map((row) => row["label"]).sort()).toEqual(["first", "second"]);
  expect(new Set(rows.map((row) => row["id"])).size).toBe(2);
});
