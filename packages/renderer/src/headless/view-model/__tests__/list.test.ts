import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  LIST_ROW_META_COLUMNS,
  LIST_ROW_META_REFERENCES,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { computeListViewModel } from "../list.ts";

// The view-model only reads entity.fields and per-field metadata, so fixtures are untyped-cast
// instead of pulling in the framework FieldDefinition union.
const entityOf = (fields: Record<string, unknown>, derivedFields?: Record<string, unknown>) =>
  ({ fields, derivedFields }) as unknown as EntityDefinition;

const taskEntity = entityOf(
  {
    title: { type: "text", required: true, sortable: true },
    done: { type: "boolean" },
    priority: { type: "number", sortable: true },
    role: { type: "select", options: ["admin", "member"] },
    labels: { type: "multiSelect", options: ["urgent", "low-priority"] },
  },
  {
    // Read-time computed by the list-query handler; the derive body never runs here.
    statusLabel: { valueType: "text", derive: () => "" },
    ageDays: { valueType: "number", derive: () => 0 },
    // Client schema entries carry only valueType + sortable (the sql spec is stripped).
    displayName: { valueType: "text", sortable: true },
    currentRent: { valueType: "money", sortable: true },
  },
);

type Input = Parameters<typeof computeListViewModel>[0];
type Options = Partial<Omit<Input, "screen">> & {
  readonly slots?: EntityListScreenDefinition["slots"];
};

// translate passes the key through so tests can assert on the key-composition convention.
function viewModel(
  columns: EntityListScreenDefinition["columns"],
  { slots, ...input }: Options = {},
) {
  return computeListViewModel({
    screen: {
      id: "tasks:screen:task-list",
      type: "entityList",
      entity: "task",
      columns,
      ...(slots && { slots }),
    },
    entity: taskEntity,
    rows: [],
    translate: (key) => key,
    featureName: "tasks",
    ...input,
  });
}

const taskLabel = (field: string) => `tasks:entity:task:field:${field}`;
const eur = { format: "currency", currency: "EUR" } as const;
const tenantReference = {
  type: "reference",
  sortable: false,
  refFeature: "tenant",
  refEntity: "tenant",
  refLabelField: "name",
};

describe("computeListViewModel", () => {
  test("string columns expand to field-name + resolved label + type", () => {
    expect(viewModel(["title", "done"]).columns).toEqual([
      { field: "title", label: taskLabel("title"), type: "text", sortable: true },
      { field: "done", label: taskLabel("done"), type: "boolean", sortable: false },
    ]);
  });

  test.each<[string, string]>([
    ["object-form column carries renderer through to the view model", "title"],
    ["derived columns accept an object-form renderer like stored columns", "ageDays"],
  ])("%s", (_name, field) => {
    expect(viewModel([{ field, renderer: eur }]).columns[0]?.renderer).toEqual(eur);
  });

  test("rows map to { id, values } with id pulled from the row", () => {
    const rows = [
      { id: "t-1", title: "first" },
      { id: "t-2", title: "second" },
    ];
    const vm = viewModel(["title"], { rows });

    expect(vm.rows).toEqual([
      { id: "t-1", values: { id: "t-1", title: "first" } },
      { id: "t-2", values: { id: "t-2", title: "second" } },
    ]);
    expect(vm.isEmpty).toBe(false);
  });

  test("empty rows list flags isEmpty for the renderer's 'no results' state", () => {
    expect(viewModel(["title"]).isEmpty).toBe(true);
  });

  test("unknown field reference throws — stale rename caught at render-time, not silently", () => {
    expect(() => viewModel(["doesNotExist"])).toThrow(/unknown field "doesNotExist"/);
  });

  const tagsRenderer = { react: { __component: "TagsCell" } };

  test("labeled column with no matching field → virtual presentational column (no throw)", () => {
    const vm = viewModel(["title", { field: "tags", label: "Tags", renderer: tagsRenderer }]);
    expect(vm.columns[1]).toEqual({
      field: "tags",
      label: "Tags",
      type: "text",
      sortable: false,
      renderer: tagsRenderer,
    });
  });

  // The renderer draws a virtual column; without one a label alone would push an empty column.
  test("labeled column with no matching field AND no renderer → throws", () => {
    expect(() => viewModel(["title", { field: "tags", label: "Tags" }])).toThrow(
      /unknown field "tags"/,
    );
  });

  test("label overrides the field-convention header on a real field", () => {
    const vm = viewModel([{ field: "title", label: "custom.header" }]);
    expect(vm.columns[0]?.label).toBe("custom.header");
  });

  test("translate is called with the expected i18n-key per field", () => {
    const spy = mock((key: string) => `T:${key}`);
    viewModel(["title", "priority"], { translate: spy });
    expect(spy).toHaveBeenCalledWith(taskLabel("title"));
    expect(spy).toHaveBeenCalledWith(taskLabel("priority"));
  });

  test("a derived-field column carries its valueType and is display-only (never sortable)", () => {
    expect(viewModel(["statusLabel", "ageDays"]).columns).toEqual([
      { field: "statusLabel", label: taskLabel("statusLabel"), type: "text", sortable: false },
      { field: "ageDays", label: taskLabel("ageDays"), type: "number", sortable: false },
    ]);
  });

  test("sortable SQL derived column is sortable, JS derive column is not", () => {
    const { columns } = viewModel(["displayName", "statusLabel"]);
    expect(columns.map((c) => [c.field, c.sortable])).toEqual([
      ["displayName", true],
      ["statusLabel", false],
    ]);
  });

  test("a derived money column is typed money and keeps the stored money row value", () => {
    const rent = { amount: 120050, currency: "EUR" };
    const vm = viewModel(["currentRent"], { rows: [{ id: "t-1", currentRent: rent }] });
    expect(vm.columns[0]).toMatchObject({ field: "currentRent", type: "money", sortable: true });
    expect(vm.rows[0]?.values["currentRent"]).toEqual(rent);
  });

  test("derived column value passes through from the row (handler already appended it)", () => {
    const row = { id: "t-1", title: "first", statusLabel: "overdue" };
    const vm = viewModel(["title", "statusLabel"], { rows: [row] });
    expect(vm.rows[0]?.values).toEqual({ id: "t-1", title: "first", statusLabel: "overdue" });
  });

  test.each<[string, string, string, string, Record<string, string>]>([
    ["select", "role", "admin", "Admin", { admin: "Admin", member: "member" }],
    [
      "multiSelect",
      "labels",
      "urgent",
      "Urgent",
      { urgent: "Urgent", "low-priority": "low-priority" },
    ],
  ])("%s field column includes translated optionLabels", (_type, field, option, text, labels) => {
    const registered = `${taskLabel(field)}:option:${option}`;
    const vm = viewModel([field], { translate: (key) => (key === registered ? text : key) });
    expect(vm.columns[0]?.optionLabels).toEqual(labels);
  });

  // Row-meta columns (id/tenantId/version/insertedAt/...) are base-table columns, never declared
  // entity fields. Driving this off LIST_ROW_META_COLUMNS pins "whatever boot accepts as a
  // row-meta column, the renderer can draw", with boot-validator/__tests__/
  // entity-list-columns.test.ts and list-row-meta-drift.test.ts guarding the other side.
  test("every row-meta column resolves to its declared type, sortable, no throw", () => {
    for (const [field, expectedType] of Object.entries(LIST_ROW_META_COLUMNS)) {
      const ref = LIST_ROW_META_REFERENCES[field];
      expect(viewModel(["title", field]).columns[1]).toEqual({
        field,
        label: taskLabel(field),
        ...(ref !== undefined
          ? {
              type: "reference",
              sortable: false,
              refFeature: ref.refFeature,
              refEntity: ref.refEntity,
              refLabelField: ref.refLabelField,
            }
          : { type: expectedType, sortable: true }),
      });
    }
  });

  // tenantId holds a GUID but renders the tenant's name; the other row-meta id columns do not.
  test("tenantId row-meta column resolves as a reference column, insertedById unchanged", () => {
    const { columns } = viewModel(["tenantId", "insertedById", "id"]);
    const plain = { type: "text", sortable: true };
    expect(columns[0]).toEqual({
      field: "tenantId",
      label: taskLabel("tenantId"),
      ...tenantReference,
    });
    expect(columns[1]).toEqual({
      field: "insertedById",
      label: taskLabel("insertedById"),
      ...plain,
    });
    expect(columns[2]).toEqual({ field: "id", label: taskLabel("id"), ...plain });
  });

  // The projectionList/relatedList shims type every field as "text", so ListColumnSpec.refEntity
  // must be evaluated before the entity.fields lookup.
  const projectionPseudoEntity = entityOf({ tenantId: { type: "text" }, type: { type: "text" } });
  const delivery: Options = { entity: projectionPseudoEntity, featureName: "delivery" };

  test("ListColumnSpec.refEntity marks a reference, even against an all-'text' pseudo-entity", () => {
    const column = {
      field: "tenantId",
      label: "delivery.log.col.tenantId",
      refEntity: "tenant:tenant",
      refLabelField: "name",
    };
    expect(viewModel([column], delivery).columns[0]).toEqual({
      field: "tenantId",
      label: "delivery.log.col.tenantId",
      ...tenantReference,
    });
  });

  test("ListColumnSpec.refEntity is ignored on a real sortable non-text field (own type wins)", () => {
    const vm = viewModel([{ field: "quantity", refEntity: "tenant:tenant" }], {
      entity: entityOf({ quantity: { type: "number", sortable: true } }),
      featureName: "delivery",
    });
    expect(vm.columns[0]).toMatchObject({ field: "quantity", type: "number", sortable: true });
    expect(vm.columns[0]?.refEntity).toBeUndefined();
  });

  test("a projectionList column without refEntity metadata stays 'text', unchanged", () => {
    const column = { field: "type", label: "delivery.log.col.type" };
    expect(viewModel([column], delivery).columns[0]).toEqual({
      ...column,
      type: "text",
      sortable: false,
    });
  });

  test("row-meta column: explicit label + renderer are passed through unchanged", () => {
    const column = { field: "insertedAt", label: "custom.created", renderer: eur };
    expect(viewModel([column]).columns[0]).toEqual({
      ...column,
      type: "timestamp",
      sortable: true,
    });
  });

  test("slots pass through unchanged for the renderer to mount", () => {
    const slots = { header: { react: { component: "HeaderRef" } } };
    expect(viewModel(["title"], { slots }).slots).toBe(slots);
  });

  test("hideOnNarrow is carried onto the column view model only when set", () => {
    const { columns } = viewModel(["title", { field: "priority", hideOnNarrow: true }]);
    expect(columns[0]?.hideOnNarrow).toBeUndefined();
    expect(columns[1]?.hideOnNarrow).toBe(true);
  });
});

describe("computeListViewModel writeOnly columns", () => {
  test("a set writeOnly value (wire: true) shows the Set label, an empty one stays null", () => {
    const vm = viewModel(["name", "apiKey"], {
      entity: entityOf({
        name: { type: "text" },
        apiKey: { type: "text", sensitive: true, writeOnly: true },
      }),
      rows: [
        { id: "a", name: "A", apiKey: true },
        { id: "b", name: "B", apiKey: null },
      ],
    });
    expect(vm.rows.map((r) => r.values["apiKey"])).toEqual(["kumiko.field.writeOnly.set", null]);
    expect(vm.rows.map((r) => r.values["name"])).toEqual(["A", "B"]);
  });
});

describe("computeListViewModel — month text fields", () => {
  test("a text field with format month gets the month renderer unless the column sets one", () => {
    const vm = viewModel(["period", { field: "dueMonth", renderer: { format: "date" } }, "note"], {
      entity: entityOf({
        period: { type: "text", format: "month" },
        dueMonth: { type: "text", format: "month" },
        note: { type: "text" },
      }),
      featureName: "hausgeld",
    });
    expect(vm.columns.map((c) => c.renderer)).toStrictEqual([
      { format: "month" },
      { format: "date" },
      undefined,
    ]);
  });
});
