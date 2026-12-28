// Which widget `kind: "select"` renders: up to three options become a radio
// group, more become a dropdown. Label length and the "" placeholder do not
// count, an explicit `display` or `radioVariant` overrules the count.
import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { defaultPrimitives } from "../index.tsx";
import { SegmentedControl } from "../segmented-select.tsx";

const { Field, Input } = defaultPrimitives;

type SelectOption = {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
};
type SelectOptions = readonly string[] | readonly SelectOption[];

const STAGES = ["Draft", "Review", "Published"];
const SIX_QUEUES = [
  "Background Jobs Queue",
  "Inbound Mail Processing",
  "Realtime Event Stream",
  "Scheduled Reporting",
  "Tenant Provisioning",
  "Search Index Rebuild",
];
const LETTERS: readonly SelectOption[] = [
  { value: "", label: "Select one" },
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
  { value: "c", label: "Gamma" },
  { value: "d", label: "Delta" },
  { value: "e", label: "Epsilon" },
];
const LANGUAGES_EN = [
  { value: "", label: "Select a language" },
  { value: "de", label: "German" },
  { value: "en", label: "English" },
  { value: "es", label: "Spanish" },
];
const LANGUAGES_DE = [
  { value: "", label: "Sprache wählen" },
  { value: "de", label: "Deutsch" },
  { value: "en", label: "Englisch" },
  { value: "es", label: "Spanisch" },
];
const PERSON_ANSWERS: readonly SelectOption[] = [
  { value: "same", label: "Ja, dieselbe Person", description: "Kontakt aktualisieren." },
  { value: "other", label: "Nein, neuer Kontakt", description: "Für eine andere Person." },
  { value: "skip", label: "Überspringen" },
];

/** Mounts the select in a field named "Status"; returns the reported values. */
function mountSelect(
  options: SelectOptions,
  props: {
    readonly value?: string;
    readonly disabled?: boolean;
    readonly display?: "radio" | "dropdown";
    readonly radioVariant?: "card";
    readonly searchable?: boolean;
  } = {},
): string[] {
  const changes: string[] = [];
  const first = options[0];
  render(
    <Field id="status" label="Status" testId="field-status">
      <Input
        kind="select"
        id="status"
        name="status"
        value={typeof first === "string" ? first : ""}
        onChange={(v) => changes.push(v)}
        options={options}
        {...props}
      />
    </Field>,
  );
  return changes;
}

const radio = (name: string) => screen.getByRole("radio", { name });
const checkedOf = (name: string) => radio(name).getAttribute("aria-checked");
const dropdown = () => screen.queryByTestId("combobox-status");
const segments = () => screen.getAllByRole("radio");
const segmentsWith = (classPart: string) =>
  segments().filter((segment) => segment.className.includes(classPart));

describe("the option count picks the widget", () => {
  test.each<[string, SelectOptions]>([
    ["3 short options", STAGES],
    ["3 options with a long label", ["Draft", "Review", "Published and archived"]],
    ["3 options with a label just past the short ones", ["Draft", "Review", "Published Status"]],
    ["3 real options plus a placeholder", LETTERS.slice(0, 4)],
    ["3 English language names", LANGUAGES_EN],
    ["3 German language names", LANGUAGES_DE],
  ])("%s → radio group", (_name, options) => {
    mountSelect(options);
    expect(dropdown()).toBeNull();
    expect(segments()).toHaveLength(3);
    expect(screen.getByTestId("field-status").contains(screen.getByRole("radiogroup"))).toBe(true);
  });

  test.each<[string, SelectOptions]>([
    ["4 options", [...STAGES, "Archived"]],
    ["5 options", [...STAGES, "Archived", "Deleted"]],
    ["6 long options", SIX_QUEUES],
    ["5 real options plus a placeholder", LETTERS],
  ])("%s → dropdown", (_name, options) => {
    mountSelect(options);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(dropdown()).not.toBeNull();
  });

  test("the placeholder is no segment and leaves every segment unchecked", () => {
    mountSelect(LANGUAGES_EN);
    expect(screen.queryByRole("radio", { name: "Select a language" })).toBeNull();
    expect(segments().map((segment) => segment.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "false",
    ]);
  });
});

describe("an explicit display overrules the count", () => {
  test('"radio" with six options', () => {
    mountSelect(SIX_QUEUES, { display: "radio" });
    expect(dropdown()).toBeNull();
    expect(segments()).toHaveLength(6);
  });

  test('"dropdown" with three options', () => {
    mountSelect(STAGES, { display: "dropdown" });
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(dropdown()).not.toBeNull();
  });

  test('"radio" without options falls back to the dropdown, not an empty group', () => {
    mountSelect([], { display: "radio" });
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(dropdown()).not.toBeNull();
  });

  test('"radio" keeps the empty option and checks it for an empty value', () => {
    mountSelect([{ value: "", label: "Any" }, ...LETTERS.slice(1, 3)], { display: "radio" });
    expect(segments()).toHaveLength(3);
    expect(checkedOf("Any")).toBe("true");
  });

  test("without display the empty option is dropped", () => {
    mountSelect([{ value: "", label: "Any" }, ...LETTERS.slice(1, 3)], { value: "a" });
    expect(segments()).toHaveLength(2);
    expect(screen.queryByRole("radio", { name: "Any" })).toBeNull();
  });
});

describe("radio group behaviour", () => {
  test.each<[string, readonly string[], "radio" | undefined, string, string]>([
    ["chosen by count", STAGES, undefined, "Review", "Draft"],
    ["forced", SIX_QUEUES, "radio", "Realtime Event Stream", "Background Jobs Queue"],
  ])("%s: named, checks the value and reports a click", (_name, options, display, value, other) => {
    const changes = mountSelect(options, { value, ...(display !== undefined && { display }) });
    screen.getByRole("radiogroup", { name: "Status" });
    expect(checkedOf(value)).toBe("true");
    expect(checkedOf(other)).toBe("false");
    fireEvent.click(radio(other));
    expect(changes).toEqual([other]);
  });

  test("labelled options render their label and report their value", () => {
    const changes = mountSelect(LETTERS.slice(1), { value: "a", display: "radio" });
    fireEvent.click(radio("Beta"));
    expect(changes).toEqual(["b"]);
  });

  test("every segment names its full label for when the ellipsis cuts it off", () => {
    mountSelect(STAGES);
    expect(radio("Published").getAttribute("title")).toBe("Published");
  });

  test("disabled prevents selection", () => {
    const changes = mountSelect(STAGES, { disabled: true });
    expect(radio("Review")).toHaveProperty("disabled", true);
    fireEvent.click(radio("Review"));
    expect(changes).toEqual([]);
  });
});

// divide-x only draws verticals between siblings in source order and misplaces
// borders once a segment wraps; collapsing per-segment borders survive that.
describe("segment layout survives wrapping", () => {
  // One shared threshold: either all segments stand in one row or each takes its own.
  const expectOneRowThreshold = () => {
    const [first, ...others] = segments().map((segment) => segment.style.flexBasis);
    expect(first).toMatch(/^calc\(\([\d.]+rem - 100%\) \* 999\)$/);
    for (const basis of others) expect(basis).toBe(first ?? "");
  };

  test("three options share one wrapping row, each with its own collapsing border", () => {
    mountSelect(STAGES);
    const group = screen.getByRole("radiogroup");
    expect(group.className).not.toContain("divide-x");
    expect(group.className).toContain("flex-wrap");
    expect(segmentsWith("border-l")).toHaveLength(3);
    expect(segmentsWith("border-t")).toHaveLength(3);
    expect(segmentsWith("-ml-px")).toHaveLength(3);
    expect(segmentsWith("-mt-px")).toHaveLength(3);
    expectOneRowThreshold();
  });

  test("many options keep the wrapping layout and grow to fill their row", () => {
    mountSelect(["a", "b", "c", "d", "e"], { display: "radio" });
    expectOneRowThreshold();
    expect(segmentsWith("grow")).toHaveLength(5);
  });

  test("in narrow columns labels stay whole and the segment wraps instead", () => {
    mountSelect(["Leistungsprinzip", "Abflussprinzip"]);
    expect(screen.getByRole("radiogroup").className).toContain("flex-wrap");
    expect(segmentsWith("whitespace-nowrap")).toHaveLength(2);
    expect(segmentsWith("overflow-wrap")).toHaveLength(0);
  });
});

describe("dropdown search field", () => {
  const MANY = ["a", "b", "c", "d", "e", "f"];

  test.each<[string, SelectOptions, { searchable?: boolean }, boolean]>([
    ["is out of sight by default for a short list", STAGES, {}, false],
    ["is visible by default from six options", MANY, {}, true],
    ["is visible on a short list with searchable: true", STAGES, { searchable: true }, true],
    ["is out of sight with searchable: false", MANY, { searchable: false }, false],
  ])("%s", (_name, options, props, visible) => {
    mountSelect(options, { display: "dropdown", ...props });
    fireEvent.click(screen.getByTestId("combobox-status"));
    const wrapper = screen.getByRole("combobox", { hidden: true }).parentElement;
    expect(wrapper?.className.includes("sr-only")).toBe(!visible);
  });

  test("searchable: false keeps every option in the list when someone types", () => {
    mountSelect(STAGES, { display: "dropdown", searchable: false });
    fireEvent.click(screen.getByTestId("combobox-status"));
    fireEvent.change(screen.getByRole("combobox", { hidden: true }), { target: { value: "zzz" } });
    expect(screen.queryByTestId("combobox-status-option-Draft")).not.toBeNull();
    expect(screen.queryByTestId("combobox-status-option-Review")).not.toBeNull();
    expect(screen.queryByTestId("combobox-status-option-Published")).not.toBeNull();
  });
});

describe("option descriptions and cards", () => {
  test("cards show title and description per option and no box for a missing one", () => {
    mountSelect(PERSON_ANSWERS, { value: "same", radioVariant: "card" });
    screen.getByRole("radiogroup");
    expect(segments()).toHaveLength(3);
    screen.getByText("Kontakt aktualisieren.");
    screen.getByText("Für eine andere Person.");
    expect(screen.getByText("Überspringen").parentElement?.children).toHaveLength(1);
  });

  test("only the current card is checked and a click on another reports it", () => {
    const changes = mountSelect(PERSON_ANSWERS, { value: "same", radioVariant: "card" });
    const other = screen.getByRole("radio", { name: /Nein, neuer Kontakt/ });
    expect(screen.getByRole("radio", { name: /Ja, dieselbe Person/ })).toHaveProperty(
      "checked",
      true,
    );
    expect(other).toHaveProperty("checked", false);
    fireEvent.click(other);
    expect(changes).toEqual(["other"]);
  });

  test("a card is clickable through its label text", () => {
    const changes = mountSelect(PERSON_ANSWERS, { value: "same", radioVariant: "card" });
    fireEvent.click(screen.getByText("Nein, neuer Kontakt"));
    expect(changes).toEqual(["other"]);
  });

  test("cards stay a radio group beyond the option threshold", () => {
    mountSelect(["a", "b", "c", "d", "e"], { radioVariant: "card" });
    expect(segments()).toHaveLength(5);
    expect(dropdown()).toBeNull();
  });

  test("without the card variant descriptions make a plain radio list, not segments", () => {
    mountSelect(PERSON_ANSWERS, { value: "same" });
    screen.getByText("Für eine andere Person.");
    screen.getByTestId("radio-list-status");
    expect(screen.queryByTestId("segmented-status")).toBeNull();
  });
});

describe("SegmentedControl", () => {
  function mountToned(value: string, props: { size?: "touch" } = {}): void {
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
        {...props}
      />,
    );
  }

  test("the selected segment takes its option tone, the unselected ones stay neutral", () => {
    mountToned("not_ok");
    expect(radio("Not OK").className).toContain("text-status-bad");
    expect(radio("OK").className).not.toContain("text-status-ok");
  });

  test("wide East Asian characters count twice towards the row width", () => {
    const widthOf = (label: string): string => {
      const { container, unmount } = render(
        <SegmentedControl
          id="w"
          name="w"
          labelProps={{ "aria-label": "Width" }}
          value="a"
          onChange={() => {}}
          options={[{ value: "a", label }]}
        />,
      );
      const width = container.querySelector<HTMLElement>("[style*='width']")?.style.width ?? "";
      unmount();
      return width;
    };
    expect(widthOf("\u5b8c\u4e86\u6e08")).toBe(widthOf("abcdef"));
  });

  test("size touch gives every segment a 44px minimum height", () => {
    mountToned("ok", { size: "touch" });
    expect(segmentsWith("min-h-11")).toHaveLength(2);
  });
});
