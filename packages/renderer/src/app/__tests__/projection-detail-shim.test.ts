// The shim turns a projectionDetail into the read-only edit form RenderEdit draws.

import { expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  synthesizeProjectionDetailEntity,
  synthesizeProjectionDetailScreen,
} from "../projection-detail-shim.ts";

type Sections = ProjectionDetailScreenDefinition["layout"]["sections"];
const detail = (sections: Sections, description?: string): ProjectionDetailScreenDefinition => ({
  id: "order-detail",
  type: "projectionDetail",
  query: "orders:query:order:detail",
  ...(description !== undefined && { description }),
  layout: { sections },
});
const amount = { field: "amount", readOnly: false };
const locked = (field: string) => ({ field, readOnly: true });
const tenant = { title: "Tenant", fields: ["tenantName"] };

// A field declared only through groups used to vanish. A section with fields and groups cannot
// pass the boot validator; the last row pins that the shim still reads both, not one of them.
test.each<[string, Sections, string[], unknown[]]>([
  [
    "a plain section",
    [{ title: "Basics", fields: [amount] }],
    ["amount"],
    [{ fields: [locked("amount")] }],
  ],
  [
    "groups only, even against readOnly: false",
    [{ title: "Basics", groups: [{ title: "Contact", fields: [amount, "email"] }] }],
    ["amount", "email"],
    [{ groups: [{ fields: [locked("amount"), locked("email")] }] }],
  ],
  [
    "a plain section next to a grouped one",
    [
      { title: "Basics", fields: [amount] },
      { title: "Parties", groups: [tenant] },
    ],
    ["amount", "tenantName"],
    [{ fields: [locked("amount")] }, { groups: [{ fields: [locked("tenantName")] }] }],
  ],
  [
    "one section with fields and groups",
    [{ title: "Mixed", fields: [amount], groups: [tenant] }],
    ["amount", "tenantName"],
    [{ fields: [locked("amount")], groups: [{ fields: [locked("tenantName")] }] }],
  ],
])("%s: every field is a known text field and read-only", (_what, sections, names, expected) => {
  const definition = detail(sections);
  const { fields } = synthesizeProjectionDetailEntity(definition.layout);
  expect(Object.entries(fields).map(([name, { type }]) => [name, type])).toEqual(
    names.map((name) => [name, "text"]),
  );
  expect(synthesizeProjectionDetailScreen(definition).layout.sections).toMatchObject(expected);
});

test("a writeForm section stays as declared: it is the one part the user edits", () => {
  const writeForm = {
    kind: "writeForm",
    title: "Add note",
    fieldDefs: { note: { type: "text", allowPlaintext: "test fixture" } },
    fields: [{ field: "note", readOnly: false }],
    handler: "orders:write:add-note",
  } as const;
  const screen = synthesizeProjectionDetailScreen(
    detail([{ title: "Basics", fields: [amount] }, writeForm]),
  );
  expect(screen.layout.sections[1]).toEqual(writeForm);
});

test.each<[string, string | undefined, Record<string, string>]>([
  ["is carried", "A placed order.", { description: "A placed order." }],
  ["stays absent without one", undefined, {}],
])("the description %s", (_what, description, expected) => {
  const { id, type, entity, layout, ...rest } = synthesizeProjectionDetailScreen(
    detail([{ title: "Basics", fields: ["name"] }], description),
  );
  expect(rest).toMatchObject(expected);
  expect("description" in rest).toBe("description" in expected);
});

test("a field's format reaches the text field, a plain field gets none", () => {
  const fields = [
    { field: "email", format: "email" },
    { field: "phone", format: "phone" },
    "name",
  ] as const;
  const entity = synthesizeProjectionDetailEntity({ sections: [{ title: "Sender", fields }] });
  expect(entity.fields["email"]).toMatchObject({ type: "text", format: "email" });
  expect(entity.fields["phone"]).toMatchObject({ type: "text", format: "phone" });
  expect(entity.fields["name"]).not.toHaveProperty("format");
});
