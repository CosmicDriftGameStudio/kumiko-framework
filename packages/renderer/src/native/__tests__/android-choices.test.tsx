import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import type { InputProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

await import("../test-setup/react-native-web-alias.ts");
// The alias installs a zero-inset mock itself, so the status-bar inset has to be set after it.
mockSafeAreaContext({ top: 24, left: 0, right: 0, bottom: 0 });
const { Platform } = await import("react-native");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeDialog } = await import("../dialog.tsx");
const { AndroidDialogHost } = await import("../android-dialog.tsx");
const { ActionSheetPresenterContext } = await import("../row-action-sheet.ts");
const { ToggleInsideListContext } = await import("../../components/multi-select-checkboxes.tsx");
const { finishModalCloseAnimation } = await import("./modal-animation.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
function setPlatform(os: "android" | "ios"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}
function useAndroid(): void {
  beforeEach(() => setPlatform("android"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));
}

const TIMEOUTS = [
  { value: "15", label: "15 Sekunden" },
  { value: "30", label: "30 Sekunden" },
  { value: "60", label: "1 Minute" },
];

const PEOPLE = [
  { value: "1", label: "Anna" },
  { value: "2", label: "Bernd" },
  { value: "3", label: "Anton" },
  { value: "4", label: "Carla" },
  { value: "5", label: "Dora" },
  { value: "6", label: "Emil" },
  { value: "7", label: "Fritz" },
  { value: "8", label: "Greta" },
  { value: "9", label: "Ida" },
];

function SelectHarness({
  onChange,
  options = TIMEOUTS,
}: {
  readonly onChange: (next: string) => void;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
}): ReactNode {
  const [value, setValue] = useState("15");
  return (
    <NativeField id="timeout" label="Bildschirm-Timeout">
      <NativeInput
        kind="select"
        id="timeout"
        name="timeout"
        options={options}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    </NativeField>
  );
}

type ComboProps = Extract<InputProps, { kind: "combobox" }>;

function ManyHarness({ onChange }: { readonly onChange: (next: readonly string[]) => void }) {
  const [many, setMany] = useState<readonly string[]>([]);
  return (
    <NativeField id="people" label="Personen">
      <NativeInput
        kind="combobox"
        id="people"
        name="people"
        options={PEOPLE.slice(0, 3)}
        multiple
        value={many}
        onChange={(next) => {
          setMany(next);
          onChange(next);
        }}
      />
    </NativeField>
  );
}

function SearchHarness(props: Partial<ComboProps> = {}) {
  const [value, setValue] = useState("");
  return (
    <NativeField id="person" label="Person">
      <NativeInput
        kind="combobox"
        id="person"
        name="person"
        options={PEOPLE}
        searchPlaceholder="Suchen"
        {...props}
        multiple={false}
        value={value}
        onChange={setValue}
      />
    </NativeField>
  );
}

describe("a single choice on Android", () => {
  useAndroid();

  test("opens a dialog with the field name as title and radio rows", async () => {
    const user = userEvent.setup();
    render(<SelectHarness onChange={() => {}} />);
    expect(screen.queryByRole("option")).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Bildschirm-Timeout" }));
    expect(screen.getByRole("heading", { name: "Bildschirm-Timeout" }).textContent).toBe(
      "Bildschirm-Timeout",
    );
    expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual([
      "15 Sekunden",
      "30 Sekunden",
      "1 Minute",
    ]);
    expect(screen.getByRole("option", { name: "15 Sekunden" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getAllByTestId("choice-marker-on")).toHaveLength(1);
    expect(screen.getAllByTestId("choice-marker-off")).toHaveLength(2);
  });

  test("a tap sets the value at once and closes the page, without a save step", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: string) => {});
    render(<SelectHarness onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Bildschirm-Timeout" }));
    await user.click(screen.getByRole("option", { name: "1 Minute" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("60");
    await finishModalCloseAnimation();
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Bildschirm-Timeout" }).textContent).toContain(
      "1 Minute",
    );
  });
});

describe("the size of a single choice on Android", () => {
  useAndroid();

  test("up to five options sit in a dialog with rounded surface, not on a page", async () => {
    const user = userEvent.setup();
    render(<SelectHarness onChange={() => {}} options={PEOPLE.slice(0, 5)} />);
    await user.click(screen.getByRole("combobox", { name: "Bildschirm-Timeout" }));
    expect(screen.queryByTestId("android-page")).toBeNull();
    expect(getComputedStyle(screen.getByTestId("android-dialog")).borderRadius).toBe("28px");
    expect(screen.getAllByRole("option")).toHaveLength(5);
  });

  test("a tap on the scrim closes the dialog and keeps the value", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: string) => {});
    render(<SelectHarness onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Bildschirm-Timeout" }));
    await user.click(screen.getByTestId("android-dialog-scrim"));
    await finishModalCloseAnimation();
    expect(screen.queryByRole("option")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("six options or more keep the page", async () => {
    const user = userEvent.setup();
    render(<SelectHarness onChange={() => {}} options={PEOPLE.slice(0, 6)} />);
    await user.click(screen.getByRole("combobox", { name: "Bildschirm-Timeout" }));
    screen.getByTestId("android-page");
    expect(screen.queryByTestId("android-dialog")).toBeNull();
    expect(screen.getAllByRole("option")).toHaveLength(6);
  });
});

describe("a choice with several values on Android", () => {
  useAndroid();

  test("each tap ticks or unticks a box and the page stays open", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: readonly string[]) => {});
    render(<ManyHarness onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Personen" }));
    expect(screen.queryAllByTestId("choice-marker-on")).toHaveLength(0);
    await user.click(screen.getByRole("option", { name: /Anna/ }));
    await user.click(screen.getByRole("option", { name: "Anton" }));
    expect(onChange).toHaveBeenLastCalledWith(["1", "3"]);
    expect(screen.getAllByTestId("choice-marker-on")).toHaveLength(2);
    expect(screen.getByRole("option", { name: /Anna/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("option", { name: "Bernd" }).getAttribute("aria-selected")).toBe(
      "false",
    );
    await user.click(screen.getByRole("option", { name: /Anna/ }));
    expect(onChange).toHaveBeenLastCalledWith(["3"]);
    expect(screen.getAllByTestId("choice-marker-on")).toHaveLength(1);
  });
});

describe("a boolean field on Android", () => {
  useAndroid();

  test("stays a switch and a tap on its name toggles it", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: boolean) => {});
    render(<SwitchHarness onChange={onChange} />);
    expect(screen.getByRole("switch", { name: "WLAN" }).matches(":checked")).toBe(false);
    await user.click(screen.getByText("WLAN"));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole("switch", { name: "WLAN" }).matches(":checked")).toBe(true);
  });
});

describe("the search in a choice on Android", () => {
  useAndroid();

  test("is a full page with the input in its bar, filters and sets the matching text in bold", async () => {
    const user = userEvent.setup();
    render(<SearchHarness />);
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    await user.type(screen.getByRole("searchbox", { name: "Suchen" }), "AN");
    expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual(["Anna", "Anton"]);
    const matches = screen.getAllByTestId("choice-match");
    expect(matches.map((part) => part.textContent)).toEqual(["An", "An"]);
    expect(matches.every((part) => getComputedStyle(part).fontWeight === "700")).toBe(true);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  test("the cross empties the input and brings every row back", async () => {
    const user = userEvent.setup();
    render(<SearchHarness />);
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    await user.type(screen.getByRole("searchbox", { name: "Suchen" }), "Ida");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getAllByRole("option")).toHaveLength(PEOPLE.length);
    expect(screen.queryByTestId("choice-match")).toBeNull();
  });

  test("a tap on a hit sets it and closes the page", async () => {
    const user = userEvent.setup();
    render(<SearchHarness />);
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    await user.type(screen.getByRole("searchbox", { name: "Suchen" }), "dor");
    await user.click(screen.getByRole("option", { name: "Dora" }));
    await finishModalCloseAnimation();
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Person" }).textContent).toContain("Dora");
  });
});

describe("a choice on iOS keeps the system action sheet", () => {
  beforeEach(() => setPlatform("ios"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("a short list goes to the presenter and opens no page", async () => {
    const user = userEvent.setup();
    const present = mock((_options: unknown, _onSelect: (index: number) => void) => {});
    const onChange = mock((_next: string) => {});
    render(
      <ActionSheetPresenterContext value={present}>
        <SelectHarness onChange={onChange} />
      </ActionSheetPresenterContext>,
    );
    await user.click(screen.getByRole("combobox", { name: "Bildschirm-Timeout" }));
    expect(present).toHaveBeenCalledTimes(1);
    expect(present.mock.calls[0]?.[0]).toMatchObject({
      title: "Bildschirm-Timeout",
      options: ["15 Sekunden", "30 Sekunden", "1 Minute", "Cancel"],
    });
    expect(screen.queryByRole("option")).toBeNull();
    present.mock.calls[0]?.[1](1);
    expect(onChange).toHaveBeenCalledWith("30");
  });
});

describe("a delete question on Android", () => {
  useAndroid();

  function deleteDialog(onConfirm: () => void, onOpenChange: (open: boolean) => void) {
    return (
      <>
        <AndroidDialogHost />
        <NativeDialog
          open
          onOpenChange={onOpenChange}
          title="Vorfall löschen?"
          description="Der Vorfall wird dauerhaft gelöscht."
          confirmLabel="Löschen"
          cancelLabel="Abbrechen"
          variant="danger"
          onConfirm={onConfirm}
        />
      </>
    );
  }

  test("is a Material dialog with title, explanation and the two buttons", () => {
    render(
      deleteDialog(
        () => {},
        () => {},
      ),
    );
    expect(screen.getByRole("heading", { name: "Vorfall löschen?" }).textContent).toBe(
      "Vorfall löschen?",
    );
    screen.getByText("Der Vorfall wird dauerhaft gelöscht.");
    expect(screen.getByRole("button", { name: "Abbrechen" }).textContent).toBe("Abbrechen");
    expect(screen.getByRole("button", { name: "Löschen" }).textContent).toBe("Löschen");
  });

  test("Delete runs the handler and closes; Cancel and a tap outside only close", async () => {
    const user = userEvent.setup();
    const onConfirm = mock(() => {});
    const onOpenChange = mock((_open: boolean) => {});
    render(deleteDialog(onConfirm, onOpenChange));
    await user.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await finishModalCloseAnimation();
    cleanup();
    const confirmed = mock(() => {});
    const changed = mock((_open: boolean) => {});
    render(deleteDialog(confirmed, changed));
    await user.click(screen.getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(confirmed).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(changed).toHaveBeenCalledWith(false));
  });
});

function SwitchHarness({ onChange }: { readonly onChange: (next: boolean) => void }): ReactNode {
  const [on, setOn] = useState(false);
  return (
    <NativeField id="wifi" label="WLAN">
      <NativeInput
        kind="boolean"
        id="wifi"
        name="wifi"
        value={on}
        onChange={(next) => {
          setOn(next);
          onChange(next);
        }}
      />
    </NativeField>
  );
}

function OptionGroupHarness({ onChange }: { readonly onChange: (next: boolean) => void }) {
  const [on, setOn] = useState(false);
  return (
    <ToggleInsideListContext value>
      <NativeField id="events" label="Events">
        <NativeInput
          kind="boolean"
          id="events"
          name="events"
          value={on}
          onChange={(next) => {
            setOn(next);
            onChange(next);
          }}
        />
      </NativeField>
    </ToggleInsideListContext>
  );
}

describe("an option of a multi-value group on Android", () => {
  useAndroid();

  test("is a checkbox, not a switch, and a tap on the box or the name ticks it", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: boolean) => {});
    render(<OptionGroupHarness onChange={onChange} />);
    expect(screen.queryByRole("switch")).toBeNull();
    const box = screen.getByRole("checkbox", { name: "Events" });
    expect(box.getAttribute("aria-checked")).toBe("false");
    await user.click(box);
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("checkbox", { name: "Events" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getAllByTestId("choice-marker-on")).toHaveLength(1);
    await user.click(screen.getByText("Events"));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });
});

describe("the page of a choice on Android", () => {
  useAndroid();

  test("keeps clear of the status bar and goes back with an arrow symbol, not a text sign", async () => {
    const user = userEvent.setup();
    render(<SelectHarness onChange={() => {}} options={PEOPLE} />);
    await user.click(screen.getByRole("combobox", { name: "Bildschirm-Timeout" }));
    expect(getComputedStyle(screen.getByTestId("android-page")).paddingTop).toBe("24px");
    const back = screen.getByRole("button", { name: "Back" });
    expect(back.textContent).toBe("←");
    expect(back.textContent).not.toContain("‹");
    await user.click(back);
    await finishModalCloseAnimation();
    expect(screen.queryByRole("option")).toBeNull();
  });
});
