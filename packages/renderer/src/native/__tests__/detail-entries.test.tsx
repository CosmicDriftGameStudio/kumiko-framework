import { describe, expect, test } from "bun:test";
import type { ListColumnViewModel } from "../../headless/index.ts";

await import("../test-setup/react-native-web-alias.ts");
const { detailEntriesOf } = await import("../list-row.tsx");

const column = (patch: Partial<ListColumnViewModel> & Pick<ListColumnViewModel, "field">) =>
  ({ label: patch.field, type: "text", ...patch }) as ListColumnViewModel;

const row = { id: "r1", values: { name: "Lease A", rentShort: "1,450 base", rent: "1,450" } };
const t = (key: string) => key;

function entriesFor(
  columns: readonly ListColumnViewModel[],
  values: Readonly<Record<string, unknown>> = row.values,
): readonly string[] {
  const shown = { ...row, values };
  return detailEntriesOf({ columns, rows: [shown] } as never, shown, "en-US", t as never, 0).map(
    (entry) => entry.field,
  );
}

describe("the detail page entries of a list row", () => {
  test("a short form for the card is left out when the list has the full column", () => {
    const fields = entriesFor([
      column({ field: "name" }),
      column({ field: "rentShort", label: "Rent", showOnNarrowOnly: true }),
      column({ field: "rent", label: "Rent", hideOnNarrow: true }),
    ]);
    expect(fields).toEqual(["rent"]);
  });

  test("a narrow-only column without a same-labelled full column stays beside an unrelated one", () => {
    const fields = entriesFor([
      column({ field: "name" }),
      column({ field: "rentShort", label: "Rent", showOnNarrowOnly: true }),
      column({ field: "start", label: "Start", hideOnNarrow: true }),
    ]);
    expect(fields).toEqual(["rentShort", "start"]);
  });

  test("a narrow-only column stays when no column has a full form", () => {
    const fields = entriesFor([
      column({ field: "name" }),
      column({ field: "rentShort", showOnNarrowOnly: true }),
    ]);
    expect(fields).toEqual(["rentShort"]);
  });

  test("the short form stays when the full column cannot be drawn in the app", () => {
    const fields = entriesFor(
      [
        column({ field: "name" }),
        column({ field: "rentShort", label: "Rent", showOnNarrowOnly: true }),
        column({ field: "rent", label: "Rent", hideOnNarrow: true }),
      ],
      { ...row.values, rent: { net: 1450 } },
    );
    expect(fields).toEqual(["rentShort"]);
  });
});
