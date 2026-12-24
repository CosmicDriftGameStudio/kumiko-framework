// Lists as an inspection checklist uses them: read-only columns, fixed rows, cells that depend
// on their row, measurements with limits, photos.

import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { EmbeddedListColumn, EmbeddedListInputProps } from "../../../index.ts";
import {
  fireEvent,
  restoreViewportWidthAfterEach,
  screen,
  waitFor,
  within,
} from "../../__tests__/test-utils.tsx";
import {
  cell,
  column,
  desktop,
  mountList,
  mountPhoneList,
  pressKey,
} from "./_embedded-list-stage.tsx";

restoreViewportWidthAfterEach();

type Row = Readonly<Record<string, unknown>>;
const isMeasurement = (row: Row) => row["kind"] === "measurement";
const isNotOk = (row: Row) => row["result"] === "not_ok";
const optionLabels = { ok: "OK", not_ok: "Not OK" };
const options = ["ok", "not_ok"];

const readOnly = (field: string, label: string, type: EmbeddedListColumn["type"]) =>
  column(field, label, type, { required: true, readOnly: true });

describe("read-only cells, fixed rows and segments", () => {
  const result = column("result", "Result", "select", { options, optionLabels, display: "radio" });
  const list = {
    columns: [readOnly("text", "Checkpoint", "text"), result, column("note", "Note", "text")],
    rows: [{ text: "Brakes", result: "", note: "" }],
  };
  const withResult = (patch: Partial<EmbeddedListColumn>) => ({
    ...list,
    columns: list.columns.map((other) => (other === result ? { ...other, ...patch } : other)),
  });
  const noteInput = () => screen.getByLabelText("Note, row 1");

  test("fixedRows removes add, remove, duplicate and move but keeps cells editable", () => {
    const onCellChange = mock();
    mountList({ ...list, fixedRows: true, onCellChange });
    expect(screen.queryByTestId("lines-add")).toBeNull();
    expect(screen.queryByTestId("lines-row-0-remove")).toBeNull();
    expect(screen.queryByTestId("lines-row-0-duplicate")).toBeNull();
    expect(screen.queryByTestId("lines-row-0-move-up")).toBeNull();
    fireEvent.change(noteInput(), { target: { value: "worn" } });
    expect(onCellChange).toHaveBeenCalledWith(0, "note", "worn");
  });

  test("fixedRows: Tab in the last editable cell does not append a row", () => {
    const onAddRow = mock(() => {});
    mountList({ ...list, fixedRows: true, onAddRow });
    pressKey(noteInput(), "Tab");
    expect(onAddRow).not.toHaveBeenCalled();
  });

  test("a select cell with display radio renders segments and reports the chosen option", () => {
    const onCellChange = mock();
    mountList({ ...list, onCellChange });
    const group = desktop().getByTestId("segmented-lines-0-result");
    expect(group.getAttribute("aria-label")).toContain("Result");
    fireEvent.click(desktop().getByTestId("segmented-lines-0-result-not_ok"));
    expect(onCellChange).toHaveBeenCalledWith(0, "result", "not_ok");
  });

  test.each<[string, Partial<EmbeddedListColumn>]>([
    ["without display", { display: undefined }],
    ["that is readOnly", { readOnly: true }],
  ])("a select cell %s renders no segments", (_name, patch) => {
    mountList(withResult(patch));
    expect(screen.queryByTestId("segmented-lines-0-result")).toBeNull();
    expect(screen.queryByTestId("segmented-lines-0-result-ok")).toBeNull();
  });
});

describe("read-only cells as plain text", () => {
  const longText = "Schutzeinrichtungen auf Funktion pruefen und dokumentieren";
  const columns = [
    column("label", "Check", "text", { readOnly: true }),
    column("kind", "Kind", "select", { readOnly: true, options, optionLabels }),
    column("due", "Due", "date", { readOnly: true }),
    column("note", "Note", "text"),
  ];
  const rows = [{ label: longText, kind: "not_ok", due: "2026-04-25", note: "n1" }];

  test("formatted text without a control, the neighbour stays an input", () => {
    mountList({ columns, rows });
    const label = desktop().getByTestId("lines-cell-0-label");
    expect(label.textContent).toBe(longText);
    expect(label.querySelector("input, button")).toBeNull();
    expect(desktop().getByTestId("lines-cell-0-kind").textContent).toBe("Not OK");
    const due = desktop().getByTestId("lines-cell-0-due").textContent;
    expect(due).toContain("2026");
    expect(due).not.toContain("2026-04-25");
    expect(desktop().getByDisplayValue("n1")).toHaveProperty("disabled", false);
  });

  test("an empty cell renders empty text", () => {
    mountList({ columns, rows: [{ label: "", note: "x" }] });
    const label = screen.getByTestId("lines-cell-0-label");
    expect(label.textContent).toBe("");
    expect(label.querySelector("input")).toBeNull();
  });

  test("on a phone the first text becomes the card title after the row number", () => {
    mountPhoneList({ columns, rows });
    const cards = within(screen.getByTestId("lines-mobile"));
    expect(cards.getByTestId("lines-row-0-title").textContent).toBe(`1 ${longText}`);
    expect(cards.getByText("Not OK").tagName).toBe("DIV");
    expect(cards.queryByDisplayValue(longText)).toBeNull();
  });
});

describe("cells that depend on their row", () => {
  const photoColumn = column("photos", "Photos", "images", {
    maxCount: 2,
    isHiddenInRow: (row) => !isNotOk(row),
  });
  const boltRow = {
    label: "Bolt torque",
    kind: "measurement",
    measured: 210,
    result: "not_ok",
    finding: "High",
  };
  const checklist: Partial<EmbeddedListInputProps> = {
    fixedRows: true,
    uploadTarget: { entityType: "inspection", fieldName: "checkpoints", entityId: "e1" },
    columns: [
      readOnly("label", "Checkpoint", "text"),
      column("measured", "Measured", "number", { isHiddenInRow: (row) => !isMeasurement(row) }),
      column("result", "Result", "select", {
        display: "radio",
        options,
        optionLabels,
        optionTones: { ok: "ok", not_ok: "bad" },
        isDerivedInRow: isMeasurement,
      }),
      column("finding", "Finding", "text", {
        isHiddenInRow: (row) => !isNotOk(row),
        isRequiredInRow: isNotOk,
      }),
      photoColumn,
    ],
    rows: [{ label: "Guard fitted", kind: "check", result: "ok" }, boltRow],
  };

  test("hidden cells render no control, a derived select is a badge", () => {
    mountList(checklist);
    expect(cell("0-measured")).toBeNull();
    expect(cell("0-finding")).toBeNull();
    expect(cell("1-measured")).not.toBeNull();
    expect(cell("1-finding")).not.toBeNull();
    expect(cell("0-result")?.querySelector("[role=radiogroup]")).not.toBeNull();
    expect(cell("1-result")?.querySelector("[role=radiogroup]")).toBeNull();
    expect(cell("1-result")?.textContent).toContain("Not OK");
  });

  test("on a phone the controls are touch sized and hidden cells are omitted", () => {
    mountPhoneList(checklist);
    expect(screen.getByTestId("lines-row-0-title").textContent).toBe("1 Guard fitted");
    expect(screen.queryByText(/^Finding/, { selector: "span" })).not.toBeNull();
    expect(cell("0-finding")).toBeNull();
    const radios = [...(cell("0-result")?.querySelectorAll("[role=radio]") ?? [])];
    expect(radios.map((radio) => radio.className.includes("min-h-11"))).toEqual([true, true]);
    expect(cell("1-measured")?.querySelector("input")?.className).toContain("h-11");
  });

  describe("photo cell", () => {
    let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
    afterEach(() => fetchSpy?.mockRestore());

    test("posts the list field and the cell as subField, appends the new ref", async () => {
      const id = "11111111-1111-4111-8111-111111111111";
      fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id }));
      const onCellChange = mock();
      mountList({ ...checklist, onCellChange });
      const input = cell("1-photos")?.querySelector("input[type=file]");
      expect(input).not.toBeNull();
      fireEvent.change(input as HTMLInputElement, {
        target: { files: [new File(["x"], "a.txt", { type: "text/plain" })] },
      });
      await waitFor(() => expect(onCellChange).toHaveBeenCalledTimes(1));
      expect(onCellChange).toHaveBeenCalledWith(1, "photos", [id]);
      const body = fetchSpy.mock.calls[0]?.[1]?.body;
      expect(body).toBeInstanceOf(FormData);
      const form = body as FormData;
      expect(form.get("fieldName")).toBe("checkpoints");
      expect(form.get("subField")).toBe("photos");
    });

    const photos = ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
    const full = { ...checklist, rows: [{ ...boltRow, photos }] };

    test("maxCount hides the add tile", () => {
      mountList(full);
      expect(cell("0-photos")).not.toBeNull();
      expect(cell("0-photos")?.querySelector("input[type=file]")).toBeNull();
    });

    test("a disabled list shows no add or remove controls", () => {
      mountList({ ...full, disabled: true });
      expect(cell("0-photos")?.querySelectorAll("button")).toHaveLength(0);
    });
  });
});

describe("measurements with limits", () => {
  const cardOnly = { readOnly: true, hiddenInCard: true };
  const columns = [
    readOnly("label", "Checkpoint", "text"),
    column("kind", "Kind", "text", { required: true, ...cardOnly }),
    column("min", "Min", "number", cardOnly),
    column("max", "Max", "number", cardOnly),
    column("measured", "Measured", "number", {
      cardLimits: { min: "min", max: "max" },
      isHiddenInRow: (row) => !isMeasurement(row),
    }),
    column("result", "Result", "select", {
      derived: true,
      options,
      optionLabels,
      cardAttachedTo: "measured",
    }),
  ];
  const gap = {
    label: "Gap",
    kind: "measurement",
    min: 0.05,
    max: 0.2,
    measured: 0.31,
    result: "not_ok",
  };
  const measurement = (row: Row = gap) => ({ columns, rows: [row], fixedRows: true });
  const cardLabels = () =>
    Array.from(
      screen.getByTestId("lines-mobile").querySelectorAll("span"),
      (span) => span.textContent,
    );

  test.each([
    ["en", "0.05", "0.31"],
    ["de", "0,05", "0,31"],
  ])("%s: read-only text and input value use the same decimals", (locale, min, measured) => {
    mountList(measurement(), locale);
    expect(screen.getByTestId("lines-cell-0-min").textContent).toBe(min);
    expect(screen.getByLabelText("Measured, row 1")).toHaveProperty("value", measured);
  });

  test("de: typing '0,4' reports 0.4", () => {
    const onCellChange = mock();
    mountList({ ...measurement(), onCellChange }, "de");
    const input = screen.getByLabelText("Measured, row 1");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "0,4" } });
    expect(onCellChange).toHaveBeenCalledWith(0, "measured", 0.4);
  });

  test("a card labels neither steering nor limit columns nor the attached result", () => {
    mountPhoneList(measurement());
    const labels = cardLabels();
    expect(labels).not.toContain("Kind");
    expect(labels).not.toContain("Min");
    expect(labels).not.toContain("Max");
    expect(labels).not.toContain("Result");
    expect(cell("0-result")?.textContent).toContain("Not OK");
  });

  test.each<[string, Row, string | undefined]>([
    ["both limits", gap, "Limit 0.05 to 0.2"],
    ["only a minimum", { ...gap, max: undefined }, "At least 0.05"],
    ["no limits", { ...gap, min: undefined, max: undefined }, undefined],
  ])("the card hint for %s", (_name, row, hint) => {
    mountPhoneList(measurement(row));
    expect(cell("0-measured")).not.toBeNull();
    expect(screen.queryByTestId("lines-cell-0-measured-limits")?.textContent).toBe(hint);
  });

  test("the result still renders unlabeled when its measurement is hidden in the row", () => {
    mountPhoneList(measurement({ label: "Guard", kind: "check", result: "ok" }));
    expect(cell("0-measured")).toBeNull();
    expect(cell("0-result")?.textContent).toContain("OK");
    expect(cardLabels()).not.toContain("Result");
  });

  test("an attached result hidden in the row is not rendered next to its measurement", () => {
    const isHiddenInRow = (row: Row) => !isMeasurement(row) || row["measured"] === undefined;
    const hidingResult = columns.map((other) =>
      other.field === "result" ? { ...other, isHiddenInRow } : other,
    );
    mountPhoneList({ ...measurement({ ...gap, measured: undefined }), columns: hidingResult });
    expect(cell("0-measured")).not.toBeNull();
    expect(cell("0-result")).toBeNull();
  });

  test("editable limits stay labelled rows and show no hint", () => {
    const editable = [
      readOnly("label", "Checkpoint", "text"),
      column("min", "Min", "number"),
      column("max", "Max", "number"),
      column("measured", "Measured", "number"),
    ];
    mountPhoneList({ ...measurement(), columns: editable });
    expect(cardLabels()).toContain("Min");
    expect(cardLabels()).toContain("Max");
    expect(screen.queryByTestId("lines-cell-0-measured-limits")).toBeNull();
  });
});
