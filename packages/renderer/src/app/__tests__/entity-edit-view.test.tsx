// When an entityEdit form is only a view of its record, and how it fills the shell.

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { editScreen, shown, showScreen, textField } from "./_screen-stage.tsx";

const RECORD = {
  id: "p1",
  version: 1,
  acknowledged: true,
  inspector: "Ines",
  day: "2026-01-02",
  photo: "11111111-1111-4111-8111-111111111111",
  photos: ["22222222-2222-4222-8222-222222222222"],
  checkpoints: [{ text: "Brakes" }],
};
const acknowledged = (eq: boolean) => ({ field: "acknowledged", eq });

type Lock = {
  readonly readOnly?: EntityEditScreenDefinition["readOnly"];
  readonly lockedWhen?: EntityDefinition["lockedWhen"];
};

function openProtocol({ readOnly, lockedWhen }: Lock, record?: Record<string, unknown>) {
  const fields = ["acknowledged", "inspector", "day", "photo", "photos", "checkpoints"];
  showScreen(
    editScreen({
      id: "protocol-edit",
      fields,
      actions: [
        { kind: "writeHandler", id: "approve", label: "Approve", handler: "app:write:approve" },
      ],
      ...(readOnly !== undefined && { readOnly }),
    }),
    {
      entity: {
        ...(lockedWhen && { lockedWhen }),
        fields: {
          acknowledged: { type: "boolean", required: false },
          inspector: textField,
          day: { type: "date", required: false },
          photo: { type: "file", required: false },
          photos: { type: "images" },
          checkpoints: { type: "embedded", multiple: true, schema: { text: { type: "text" } } },
        },
      },
      translations: {
        en: {
          "screen:protocol-edit.title": "Edit protocol",
          "screen:protocol-edit.view.title": "Protocol",
        },
      },
      ...(record && { entityId: "p1", data: record }),
    },
  );
  return waitFor(() =>
    expect(shown.inputs["inspector"] ?? screen.queryByTestId("field-value-inspector")).toBeTruthy(),
  );
}

const formButtons = () =>
  ["submit", "discard", "delete", "cancel", "action-approve"].filter(
    (id) => screen.queryByTestId(`render-edit-${id}`) !== null,
  );

/** One entry per name and value with its last props: a re-render draws every input again. */
function fileInputs() {
  const files = shown.inputRenders.filter(({ kind }) => kind === "file" || kind === "image");
  return [
    ...new Map(
      files.map((file) => [`${file.name}|${JSON.stringify(file.value ?? null)}`, file]),
    ).values(),
  ];
}

describe("entityEdit as a view", () => {
  const { acknowledged: _missing, ...withoutLockField } = RECORD;
  test.each<[string, Lock, Record<string, unknown>]>([
    ["screen.readOnly matches", { readOnly: acknowledged(true) }, RECORD],
    ["entity.lockedWhen matches", { lockedWhen: acknowledged(true) }, RECORD],
    [
      "the record misses the lock field (fail-closed)",
      { lockedWhen: acknowledged(true) },
      withoutLockField,
    ],
    [
      "screen.readOnly does not match but entity.lockedWhen does",
      { lockedWhen: acknowledged(true), readOnly: acknowledged(false) },
      RECORD,
    ],
  ])("%s: every field is locked, only cancel and record actions stay", async (_n, lock, record) => {
    await openProtocol(lock, record);
    expect(screen.getByTestId("field-value-inspector").textContent).toBe("Ines");
    expect(screen.getByTestId("field-value-day").textContent).not.toBe("");
    expect(shown.embeddedList?.disabled).toBe(true);
    // The single file and the one stored image: a view offers no empty slot to add another.
    expect(fileInputs().map(({ disabled }) => disabled)).toStrictEqual([true, true]);
    expect(formButtons()).toEqual(["cancel", "action-approve"]);
    expect(shown.form?.title).toBe("Protocol");
  });

  const open = { ...RECORD, acknowledged: false };
  test.each<[string, Lock]>([
    ["screen.readOnly", { readOnly: acknowledged(true) }],
    ["entity.lockedWhen", { lockedWhen: acknowledged(true) }],
  ])("a record %s does not match stays editable", async (_name, lock) => {
    await openProtocol(lock, open);
    expect(shown.inputs["inspector"]?.disabled).toBeFalsy();
    expect(shown.embeddedList?.disabled).toBeFalsy();
    expect(fileInputs().length).toBeGreaterThan(2);
    expect(fileInputs().some(({ disabled }) => disabled !== true)).toBe(true);
    expect(formButtons()).toEqual(["submit", "delete", "cancel", "action-approve"]);
    expect(shown.form?.title).toBe("Edit protocol");
  });

  test("create ignores readOnly", async () => {
    await openProtocol({ readOnly: true });
    expect(shown.inputs["inspector"]?.disabled).toBeFalsy();
    expect(formButtons()).toContain("submit");
  });
});

describe("entityEdit fillHeight", () => {
  test.each([
    ["by default the form fills the shell with a pinned action bar", {}, true],
    ["fillHeight: false gives the scrolling back to the page", { fillHeight: false }, false],
  ])("%s", (_name, overrides, fills) => {
    showScreen(editScreen(overrides));
    expect(Boolean(shown.form?.fillHeight)).toBe(fills);
    expect(Boolean(shown.form?.stickyActions)).toBe(fills);
  });
});
