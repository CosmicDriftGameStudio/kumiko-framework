// A row appended by Tab and left empty must not block the save.

import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { EmbeddedListInputProps } from "../../primitives.tsx";
import { createMockDispatcher } from "../../testing.ts";
import { itemScreen, saveButton, settle, showEdit, textField } from "./_render-edit-stage.tsx";

const entity: EntityDefinition = {
  name: "item",
  fields: {
    name: textField,
    lines: {
      type: "embedded",
      multiple: true,
      minItems: 1,
      schema: {
        label: { type: "text", allowPlaintext: "test fixture" },
        quantity: { type: "number" },
        total: { type: "number" },
      },
      derived: { total: { op: "sum", from: ["quantity"] } },
    },
  },
};

async function saveAfter(rows: readonly Record<string, unknown>[]) {
  const sent: unknown[] = [];
  let list: EmbeddedListInputProps | undefined;
  showEdit({
    entity,
    screen: itemScreen([{ title: "Main", fields: ["name", "lines"] }]),
    initial: { name: "Invoice", lines: [] },
    writeCommand: "items:write:item:create",
    dispatcher: createMockDispatcher({
      write: (_type, payload) => {
        sent.push(payload);
        return { isSuccess: true, data: {} };
      },
    }),
    primitives: {
      EmbeddedListInput: (props) => {
        list = props;
        return null;
      },
    },
  });
  for (const [index, row] of rows.entries()) {
    await settle(() => list?.onAddRow());
    for (const [cell, value] of Object.entries(row)) {
      await settle(() => list?.onCellChange(index, cell, value));
    }
  }
  await settle(() => saveButton().click());
  return sent;
}

describe("RenderEdit: untouched rows at the end of an embedded list", () => {
  test("are not sent, even with a computed cell", async () => {
    const sent = await saveAfter([{ label: "Paint", quantity: 2 }, {}]);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain('"lines":[{"label":"Paint","quantity":2,"total":2}]');
  });

  test("a row with any typed content is still sent for checking", async () => {
    const sent = await saveAfter([{ label: "Paint" }, { quantity: 3 }, { label: "" }]);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain(
      '"lines":[{"label":"Paint"},{"quantity":3,"total":3}]',
    );
  });

  test("a list with only an empty row still fails minItems", async () => {
    const sent = await saveAfter([{}]);
    expect(JSON.stringify(sent)).not.toContain('"lines":[{');
    expect(JSON.stringify(sent)).toContain('"lines":[]');
  });
});
