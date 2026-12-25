import { describe, expect, test } from "bun:test";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { promptTemplateVersionEntity } from "../entity.ts";

function pgTypeOf(table: unknown, dbName: string): string | undefined {
  const cols = (table as { columns?: ReadonlyArray<{ name: string; pgType?: string }> }).columns;
  return cols?.find((c) => c.name === dbName)?.pgType;
}

describe("promptTemplateVersionEntity — DDL (regression)", () => {
  test("revision column is integer, not double precision", () => {
    const table = buildEntityTable(promptTemplateVersionEntity);
    expect(pgTypeOf(table, "revision")).toBe("integer");
  });

  test("model settings columns are nullable so older revisions stay valid", () => {
    const table = buildEntityTable(promptTemplateVersionEntity);
    expect(pgTypeOf(table, "max_tokens")).toBe("integer");
    for (const field of ["providerId", "model", "effort", "maxTokens"] as const) {
      expect(promptTemplateVersionEntity.fields[field].required).toBe(false);
    }
  });
});
