import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { stripPii } from "../pii.ts";

describe("stripPii", () => {
  const names = new Set(["email"]);

  test("dates and Temporal values survive as ISO strings, also nested, while pii keys are cut", () => {
    const instant = Temporal.Instant.from("2026-12-01T10:00:00Z");
    const result = stripPii(
      {
        rows: [
          {
            email: "a@b.test",
            date: new Date("2026-11-30T00:00:00Z"),
            insertedAt: instant,
            nested: { changedAt: new Date("2026-12-02T08:30:00Z"), email: "x" },
          },
        ],
      },
      names,
    );
    expect(JSON.parse(JSON.stringify(result))).toEqual({
      rows: [
        {
          date: "2026-11-30T00:00:00.000Z",
          insertedAt: instant.toJSON(),
          nested: { changedAt: "2026-12-02T08:30:00.000Z" },
        },
      ],
    });
  });

  test("a class instance is still stripped: its pii field never passes", () => {
    class Row {
      readonly email = "a@b.test";
      readonly label = "visible";
    }
    expect(JSON.parse(JSON.stringify(stripPii({ rows: [new Row()] }, names)))).toEqual({
      rows: [{ label: "visible" }],
    });
  });
});
