import { expect, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import type { ListColumnViewModel } from "../../headless/index.ts";

await import("../test-setup/react-native-web-alias.ts");
const { detailEntriesOf } = await import("../row-detail-content.ts");

type Column = ListColumnViewModel;
const column = (field: string, patch: Partial<Column> = {}): Column => ({
  field,
  label: field,
  type: "text",
  sortable: false,
  ...patch,
});
const entriesOf = (columns: readonly Column[], values: Readonly<Record<string, unknown>>) =>
  detailEntriesOf({ columns }, { id: "r1", values }, "en-US", (key: string) => key, 0);

const name = column("name");
const short = column("rentShort", { label: "Rent", showOnNarrowOnly: true });
const full = column("rent", { label: "Rent", hideOnNarrow: true });
const start = column("start", { label: "Start", hideOnNarrow: true });
const lease = { name: "Lease A", rentShort: "1,450 base", rent: "1,450", start: "May 1" };

test.each<[string, columns: Column[], rent: unknown, fields: string[]]>([
  ["is left out when the list has the full column", [name, short, full], "1,450", ["rent"]],
  ["stays beside an unrelated column", [name, short, start], "1,450", ["rentShort", "start"]],
  ["stays when no column has a full form", [name, short], "1,450", ["rentShort"]],
  [
    "stays when the full column cannot be drawn in the app",
    [name, short, full],
    { net: 1450 },
    ["rentShort"],
  ],
])("on a row's detail page the card's short form %s", (_name, columns, rent, fields) => {
  expect(entriesOf(columns, { ...lease, rent }).map(({ field }) => field)).toEqual(fields);
});

test("a list column with the phone format dials on the page drawn from the row", () => {
  const columns = [name, column("phone", { renderer: { format: "phone" } }), column("city")];
  const entries = entriesOf(columns, { name: "Ada", phone: "+49 30 99", city: "Berlin" });
  expect(entries.map(({ field, contactHref }) => [field, contactHref])).toEqual([
    ["phone", "tel:+493099"],
    ["city", undefined],
  ]);
});

test("an erased status detail reads as deleted on the row's page", () => {
  const status = column("status", { badgeDetailField: "reason" });
  const [entry] = entriesOf([name, status], {
    name: "Ada",
    status: "Closed",
    reason: PII_ERASED_SENTINEL,
  });
  expect(entry?.value).toBe("Closed · kumiko.pii.erased");
});

test("an empty column the narrow list leaves out has no line, other empty columns keep theirs", () => {
  const columns = [name, column("city"), column("correctedAt", { hideOnNarrow: true })];
  expect(entriesOf(columns, { name: "Ada" }).map(({ field }) => field)).toEqual(["city"]);
});
