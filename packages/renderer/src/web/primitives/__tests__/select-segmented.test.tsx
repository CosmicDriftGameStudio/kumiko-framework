// Segment control for `kind: "select"` with a small closed option set
// (edit-existing screenshot feedback): a Status field with 3 short values
// no longer stretches into a full-width dropdown. Threshold: ≤4 options —
// otherwise the unchanged ComboboxInput dropdown. Label length is explicitly
// not part of the threshold.

import { describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { defaultPrimitives } from "../index.tsx";
import { SegmentedControl } from "../segmented-select.tsx";

const { Field, Input } = defaultPrimitives;

type SelectOption = { readonly value: string; readonly label: string };

function renderSelect(
  options: readonly string[] | readonly SelectOption[],
  overrides: {
    readonly value?: string;
    readonly disabled?: boolean;
    readonly display?: "radio";
  } = {},
) {
  const changes: string[] = [];
  const first = options[0];
  const { value = typeof first === "string" ? first : "", ...rest } = overrides;
  const view = render(
    <Field id="status" label="Status" testId="field-status">
      <Input
        kind="select"
        id="status"
        name="status"
        value={value}
        onChange={(v) => changes.push(v)}
        options={options}
        {...rest}
      />
    </Field>,
  );
  return { ...view, changes };
}

const radio = (name: string) => screen.getByRole("radio", { name });
const checkedOf = (name: string) => radio(name).getAttribute("aria-checked");

const STAGES = ["Draft", "Review", "Published"];
const LETTERS: readonly SelectOption[] = [
  { value: "", label: "Select one" },
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
  { value: "c", label: "Gamma" },
  { value: "d", label: "Delta" },
  { value: "e", label: "Epsilon" },
];

describe("DefaultInput select → segmented control (edit-existing feedback)", () => {
  test.each<[string, readonly string[] | readonly SelectOption[]]>([
    ["≤4 short options", STAGES],
    ["3 options with a long label (a radio list)", ["Draft", "Review", "Published and archived"]],
    [
      "a long label that no longer pushes into the dropdown",
      ["Draft", "Review", "Published Status"],
    ],
    ["3 real options plus a placeholder", LETTERS.slice(0, 4)],
  ])("%s → segments, not the dropdown", (_name, options) => {
    renderSelect(options);
    expect(screen.queryByTestId("combobox-status")).toBeNull();
    screen.getByRole("radiogroup");
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByTestId("field-status").querySelector("[role=radiogroup]")).not.toBeNull();
  });

  test.each<[string, readonly string[] | readonly SelectOption[]]>([
    ["4 options", [...STAGES, "Archived"]],
    ["5 options", [...STAGES, "Archived", "Deleted"]],
    ["5 real options plus a placeholder", LETTERS],
  ])("%s → dropdown", (_name, options) => {
    renderSelect(options);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    screen.getByTestId("combobox-status");
  });

  test("clicking a segment reports the same value the dropdown's onChange would give", () => {
    const { changes } = renderSelect(STAGES);
    fireEvent.click(radio("Review"));
    expect(changes).toEqual(["Review"]);
  });

  test("group has an accessible name and the selected segment is aria-checked", () => {
    renderSelect(STAGES, { value: "Review" });
    screen.getByRole("radiogroup", { name: "Status" });
    expect(checkedOf("Review")).toBe("true");
    expect(checkedOf("Draft")).toBe("false");
  });

  test("every segment names its full label for when the ellipsis cuts it off", () => {
    renderSelect(STAGES);
    expect(radio("Published").getAttribute("title")).toBe("Published");
  });

  test("disabled prevents selection", () => {
    const { changes } = renderSelect(STAGES, { disabled: true });
    const review = radio("Review");
    expect((review as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(review);
    expect(changes).toEqual([]);
  });
});

// offlot-app's language picker: same four option values, the German
// translations land at 14 chars and the English ones above it.
const LANGUAGE_OPTIONS_EN = [
  { value: "", label: "Select a language" },
  { value: "de", label: "German" },
  { value: "en", label: "English" },
  { value: "es", label: "Spanish" },
];

const LANGUAGE_OPTIONS_DE = [
  { value: "", label: "Sprache wählen" },
  { value: "de", label: "Deutsch" },
  { value: "en", label: "Englisch" },
  { value: "es", label: "Spanisch" },
];

function renderedSelectWidget(
  options: readonly SelectOption[],
): "radiogroup" | "combobox" | "neither" {
  const { container, unmount } = renderSelect(options);
  const hasRadioGroup = container.querySelector('[role="radiogroup"]') !== null;
  const hasCombobox = container.querySelector('[data-testid="combobox-status"]') !== null;
  unmount();
  if (hasRadioGroup) return "radiogroup";
  return hasCombobox ? "combobox" : "neither";
}

describe("DefaultInput select → widget choice is independent of the UI language", () => {
  test("translated labels of different lengths pick the same widget", () => {
    expect(renderedSelectWidget(LANGUAGE_OPTIONS_EN)).toBe(
      renderedSelectWidget(LANGUAGE_OPTIONS_DE),
    );
  });

  test("and that widget is the segmented control both times", () => {
    expect(renderedSelectWidget(LANGUAGE_OPTIONS_EN)).toBe("radiogroup");
    expect(renderedSelectWidget(LANGUAGE_OPTIONS_DE)).toBe("radiogroup");
  });
});

// A "" value is the unselected placeholder, not a real choice — a radio
// group can't render an unchecked-everything state as its own segment.
describe("DefaultInput select → placeholder option is excluded from the segmented control", () => {
  test("the placeholder does not render as its own segment and is not counted", () => {
    renderSelect(LANGUAGE_OPTIONS_EN);
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.queryByRole("radio", { name: "Select a language" })).toBeNull();
    for (const segment of screen.getAllByRole("radio")) {
      expect(segment.getAttribute("aria-checked")).toBe("false");
    }
  });
});

// divide-x only draws verticals between siblings in source order, which
// misplaces borders the moment a segment wraps to a new row — replaced by a
// per-segment top/left border that collapses onto its neighbour regardless
// of wrap arrangement.
describe("DefaultInput select → segmented control borders survive wrapping", () => {
  function expectClasses(groupClass: string, segmentClasses: readonly string[]) {
    expect(screen.getByRole("radiogroup").className).toContain(groupClass);
    for (const segment of screen.getAllByRole("radio")) {
      for (const name of segmentClasses) expect(segment.className).toContain(name);
    }
  }

  test("each segment carries its own collapsing top/left border instead of divide-x", () => {
    renderSelect(STAGES);
    expect(screen.getByRole("radiogroup").className).not.toContain("divide-x");
    expectClasses("", ["border-l", "border-t", "-ml-px", "-mt-px"]);
  });

  test("few options share one wrapping row at equal basis", () => {
    renderSelect(STAGES);
    expectClasses("flex-wrap", ["basis-0"]);
  });

  test("many options keep the wrapping layout and grow to fill their row", () => {
    renderSelect(["a", "b", "c", "d", "e"], { display: "radio" });
    expectClasses("w-fit", ["grow"]);
  });

  test("in narrow columns labels stay whole and the segment wraps to the next row instead", () => {
    renderSelect(["Leistungsprinzip", "Abflussprinzip"]);
    expectClasses("flex-wrap", ["whitespace-nowrap"]);
    for (const segment of screen.getAllByRole("radio")) {
      expect(segment.className).not.toContain("overflow-wrap");
    }
  });
});

describe("explicit display=radio keeps the empty option as a segment", () => {
  const options: readonly SelectOption[] = [{ value: "", label: "Any" }, ...LETTERS.slice(1, 3)];

  test("display=radio renders the empty option and marks it checked for an empty value", () => {
    renderSelect(options, { display: "radio" });
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(checkedOf("Any")).toBe("true");
  });

  test("the heuristic path still drops the empty option", () => {
    renderSelect(options, { value: "a" });
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryByRole("radio", { name: "Any" })).toBeNull();
  });
});

describe("SegmentedControl tones and touch size", () => {
  function renderToned(value: string, size?: "touch") {
    render(
      <SegmentedControl
        id="result"
        name="result"
        labelProps={{ "aria-label": "Result" }}
        value={value}
        onChange={() => {}}
        options={[
          { value: "ok", label: "OK" },
          { value: "not_ok", label: "Not OK" },
        ]}
        tones={{ ok: "ok", not_ok: "bad" }}
        {...(size !== undefined && { size })}
      />,
    );
  }

  test("the selected segment takes its option tone, the unselected ones stay neutral", () => {
    renderToned("not_ok");
    expect(screen.getByRole("radio", { name: "Not OK" }).className).toContain("text-status-bad");
    expect(screen.getByRole("radio", { name: "OK" }).className).not.toContain("text-status-ok");
  });

  test("size touch gives every segment a 44px minimum height", () => {
    renderToned("ok", "touch");
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio.className).toContain("min-h-11");
    }
  });
});
