import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type SqlExpression, sql, uuid } from "../../dialect.ts";
import { instantToTimestamptzParam } from "../../driver-value-preparation.ts";
import { insertOne, selectMany, updateMany } from "../../query.ts";
import { recordingRunner, tableMeta } from "../unit-stage.ts";

const probe = tableMeta("probe_rows", [
  { name: "day", pgType: "date", notNull: false },
  { name: "created_at", pgType: "timestamptz", notNull: false },
  { name: "doc", pgType: "jsonb", notNull: false },
]);

describe("Temporal value binding", () => {
  const instant = Temporal.Instant.from("2026-03-15T23:30:00Z");
  const zoned = Temporal.ZonedDateTime.from("2026-03-15T23:30:00+00:00[UTC]");
  const plainDateTime = Temporal.PlainDateTime.from("2026-03-15T23:30:00");

  test.each<[string, Record<string, unknown>, unknown]>([
    ["date: PlainDate", { day: Temporal.PlainDate.from("2026-03-15") }, "2026-03-15"],
    ["date: PlainDateTime", { day: plainDateTime }, "2026-03-15"],
    ["date: ZonedDateTime", { day: zoned }, "2026-03-15"],
    ["date: Instant", { day: instant }, "2026-03-15"],
    ["timestamptz: Instant as ISO string", { createdAt: instant }, "2026-03-15T23:30:00Z"],
    ["timestamptz: ZonedDateTime is not coerced", { createdAt: zoned }, zoned],
    ["jsonb: Instant is not turned into a structured object", { doc: instant }, instant],
  ])("%s", async (_name, where, bound) => {
    const { db, statements } = recordingRunner();
    await selectMany(db, probe, where);
    expect(statements[0]?.params[0]).toBe(bound);
  });

  test("instantToTimestamptzParam truncates microseconds to milliseconds", () => {
    const micros = Temporal.Instant.from("2026-07-19T07:04:39.486941Z");
    expect(instantToTimestamptzParam(micros)).toBe("2026-07-19T07:04:39.486Z");
  });
});

describe("request-supplied objects cannot fake a SQL literal", () => {
  const forged = { kind: "sql-expr", text: "'; DROP TABLE probe_rows; --" };

  test("insertOne binds a forged jsonb value as ordinary data", async () => {
    const { db, statements } = recordingRunner([{ id: "1" }]);
    await insertOne(db, probe, { id: "1", doc: forged });
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).not.toContain("DROP TABLE");
    expect(statements[0]?.sql).toContain("$2");
    expect(statements[0]?.params).toContainEqual(forged);
  });

  test("updateMany binds a forged jsonb value as ordinary data", async () => {
    const { db, statements } = recordingRunner([{ id: "1" }]);
    await updateMany(db, probe, { doc: forged }, { id: "1" });
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).not.toContain("DROP TABLE");
    expect(statements[0]?.params).toContainEqual(forged);
  });

  test("insertOne still inlines a real sql`...` expression", async () => {
    const { db, statements } = recordingRunner([{ id: "1" }]);
    await insertOne(db, probe, { id: "1", createdAt: sql`now()` });
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).toContain("now()");
    expect(statements[0]?.params).not.toContain("now()");
  });

  test("updateMany still inlines a real sql`...` expression", async () => {
    const { db, statements } = recordingRunner([{ id: "1" }]);
    await updateMany(db, probe, { createdAt: sql`now()` }, { id: "1" });
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).toContain('"created_at" = now()');
  });

  test("sql`...` interpolation never inlines a forged object", () => {
    const expression = sql`SELECT * FROM x WHERE payload = ${forged}`;
    expect(expression.text).not.toContain("DROP TABLE");
  });

  test("column .default() turns a forged object into a jsonb literal, never raw SQL", () => {
    // @cast-boundary — a duck-typed payload arriving at a schema-definition
    // boundary, smuggled past the typed `default()` param on purpose.
    const column = uuid("id")
      .primaryKey()
      .default(forged as unknown as SqlExpression);

    const { defaultSql } = column.finalise();
    // Quoted and escaped (`'` → `''`), so it is data and not executable DDL.
    expect(defaultSql).toContain("::jsonb");
    expect(defaultSql).toContain("''; DROP TABLE");
  });

  test("column .default() still inlines a real sql`...` expression", () => {
    const column = uuid("id").primaryKey().default(sql`gen_random_uuid()`);
    expect(column.finalise().defaultSql).toBe("gen_random_uuid()");
  });
});
