import type { DataTableProps } from "../../primitives.tsx";

export const LEASE_COLUMNS: DataTableProps["columns"] = [
  { field: "tenant", label: "Mieter", type: "text", sortable: false },
  { field: "property", label: "Objekt", type: "text", sortable: false },
  { field: "coldRent", label: "Kaltmiete", type: "money", sortable: false },
  { field: "start", label: "Beginn", type: "date", sortable: false },
  {
    field: "status",
    label: "Status",
    type: "select",
    sortable: false,
    optionLabels: { active: "Laufend", "notice-given": "Gekündigt", ended: "Beendet" },
  },
];

const LEASES: readonly [string, string, string, number, string, string][] = [
  ["l1", "Anna Becker", "Lindenstraße 12, 2. OG links", 85000, "2021-03-01", "active"],
  ["l2", "Jonas Weber", "Lindenstraße 12, EG rechts", 72050, "2019-07-01", "active"],
  ["l3", "Familie Yilmaz", "Gartenweg 4, Haus", 129000, "2022-11-15", "notice-given"],
  ["l4", "Sabine Köhler", "Marktplatz 3, Laden", 210000, "2018-01-01", "active"],
  ["l5", "Peter Lang", "Gartenweg 4, Wohnung 2", 64500, "2020-05-01", "ended"],
  ["l6", "Mira Hoffmann", "Bahnhofstraße 21, DG", 91000, "2023-09-01", "active"],
];

export const LEASE_ROWS: DataTableProps["rows"] = LEASES.map(
  ([id, tenant, property, amount, start, status]) => ({
    id,
    values: { id, tenant, property, coldRent: { amount, currency: "EUR" }, start, status },
  }),
);
