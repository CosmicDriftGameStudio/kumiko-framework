import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const {
  NativeButtonCell,
  NativeCell,
  NativeContentUnavailable,
  NativeGroup,
  NativeMailRow,
  NativeParagraphCell,
  NativeSectionHeader,
  NativeStatusCell,
  NativeSwitchCell,
  NativeTextCell,
  NativeTitleSubtitle,
  NativeValueCell,
  isTruncatedAt,
} = await import("../system-cells.tsx");
const { COLORS, DARK_COLORS } = await import("../palette.ts");
const { NativeThemeProvider } = await import("../theme.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { pickSwipeActions } = await import("../row-swipe.tsx");

afterEach(cleanup);

const noop = (): void => {};

const seen: string[][] = [];
const picked: string[] = [];

function StandInSwipeRow({
  actions,
  children,
}: {
  readonly actions: readonly { readonly id: string; readonly fill: string }[];
  readonly children: ReactNode;
}): ReactNode {
  seen.push(actions.map((action) => `${action.id}:${action.fill}`));
  return children;
}

function StandInMenu({
  actions,
  onPick,
  children,
}: {
  readonly actions: readonly { readonly id: string }[];
  readonly onPick: (id: string) => void;
  readonly children: ReactNode;
}): ReactNode {
  picked.push(...actions.map((action) => action.id));
  onPick("done");
  return children;
}

function everyCell(): ReactElement {
  return (
    <>
      <NativeGroup title="Gruppe" footer="Fußzeile">
        <NativeCell title="Haus" value="Goethestraße" symbol="home" onPress={noop} />
        <NativeCell title="Offen" count={3} tone="bad" symbol="alert-triangle" onPress={noop} />
        <NativeValueCell label="Beleg" value="B-17" />
        <NativeButtonCell title="Antworten" onPress={noop} />
        <NativeTextCell value="" onChangeText={noop} placeholder="Was ist los?" multiline />
        <NativeStatusCell tone="warn" text="Keine Kostenobergrenze" subtitle="Bitte prüfen" />
      </NativeGroup>
      <NativeMailRow
        avatarText="AB"
        title="Anna Beck"
        time="21:52"
        subject="Heizung"
        preview="Bitte morgen vorbeikommen."
        onPress={noop}
      />
      <NativeTitleSubtitle text="Stand 00:57" />
      <NativeContentUnavailable symbol="inbox" title="Nichts da" text="Alles erledigt." />
    </>
  );
}

describe("every cell", () => {
  test("renders with the light and the dark palette", () => {
    for (const theme of [COLORS, DARK_COLORS]) {
      render(<NativeThemeProvider theme={theme}>{everyCell()}</NativeThemeProvider>);
      for (const text of [
        "Gruppe",
        "Fußzeile",
        "Haus",
        "Goethestraße",
        "Beleg",
        "B-17",
        "Antworten",
        "Keine Kostenobergrenze",
        "Bitte prüfen",
        "Anna Beck",
        "Stand 00:57",
        "Nichts da",
        "Alles erledigt.",
      ]) {
        screen.getByText(text);
      }
      screen.getByPlaceholderText("Was ist los?");
      cleanup();
    }
  });
});

describe("NativeGroup", () => {
  test("puts a rule above every cell but the first", () => {
    render(
      <NativeGroup>
        <NativeCell title="Eins" onPress={noop} />
        <NativeCell title="Zwei" onPress={noop} />
        <NativeValueCell label="Drei" value="3" />
      </NativeGroup>,
    );
    const ruleCount = (testId: string): number =>
      screen.getByTestId(testId).querySelectorAll("[aria-hidden]").length;
    expect(ruleCount("cell-Eins")).toBeLessThan(ruleCount("cell-Zwei") + 1);
    expect(screen.getByTestId("cell-Zwei").children.length).toBeGreaterThan(
      screen.getByTestId("cell-Eins").children.length,
    );
    expect(screen.getByTestId("value-cell-Drei").children.length).toBe(3);
  });
});

describe("NativeValueCell layout", () => {
  test("a long label shrinks and leaves room for the value", () => {
    render(<NativeValueCell label="A very long label" value="3" />);
    const label = getComputedStyle(screen.getByText("A very long label"));
    expect(label.flexShrink).toBe("1");
    expect(label.maxWidth).toBe("60%");
  });
});

describe("NativeCell", () => {
  test("runs onPress on a tap and names the count next to the title", async () => {
    const onPress = mock(() => {});
    render(<NativeCell title="Offen" count={3} onPress={onPress} />);
    screen.getByText("3");
    await userEvent.setup().click(screen.getByRole("button", { name: /Offen/ }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe("NativeValueCell", () => {
  test("reads label and value as one phrase", () => {
    render(<NativeValueCell label="Beleg" value="B-17" />);
    expect(screen.getByTestId("value-cell-Beleg").getAttribute("aria-label")).toBe("Beleg, B-17");
  });
});

describe("NativeButtonCell", () => {
  test("a disabled one takes no tap", async () => {
    const onPress = mock(() => {});
    render(<NativeButtonCell title="Löschen" destructive disabled onPress={onPress} />);
    await userEvent.setup({ pointerEventsCheck: 0 }).click(screen.getByText("Löschen"));
    expect(onPress).not.toHaveBeenCalled();
  });

  test("a disabled one tells screen readers on the button itself", () => {
    render(<NativeButtonCell title="Löschen" disabled onPress={() => {}} />);
    const button = screen.getByRole("button", { name: "Löschen" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("NativeTextCell", () => {
  test("hands over typed text and names the field after its placeholder", async () => {
    const onChangeText = mock((_text: string) => {});
    render(<NativeTextCell value="" onChangeText={onChangeText} placeholder="Antwort" />);
    const input = screen.getByLabelText("Antwort");
    await userEvent.setup().type(input, "a");
    expect(onChangeText).toHaveBeenCalledWith("a");
  });
});

describe("NativeTextCell extras", () => {
  test("passes maxLength and onFocus on and hands the input out as ref", async () => {
    const onFocus = mock(() => {});
    const ref = { current: null as HTMLInputElement | null };
    render(
      <NativeTextCell
        value=""
        onChangeText={noop}
        placeholder="Titel"
        maxLength={5}
        onFocus={onFocus}
        ref={ref as never}
      />,
    );
    const input = screen.getByLabelText("Titel");
    expect(input.getAttribute("maxlength")).toBe("5");
    await userEvent.setup().click(input);
    expect(onFocus).toHaveBeenCalled();
    expect(ref.current).not.toBeNull();
  });
});

describe("NativeSwitchCell", () => {
  test("a tap on the row flips the value, a disabled one does not", async () => {
    const onValueChange = mock((_next: boolean) => {});
    const { rerender } = render(
      <NativeSwitchCell
        title="Push"
        subtitle="Bei Fristen"
        value={false}
        onValueChange={onValueChange}
      />,
    );
    screen.getByText("Bei Fristen");
    await userEvent.setup().click(screen.getByText("Push"));
    expect(onValueChange).toHaveBeenCalledWith(true);
    onValueChange.mockClear();
    rerender(<NativeSwitchCell title="Push" value onValueChange={onValueChange} disabled />);
    await userEvent.setup().click(screen.getByText("Push"));
    expect(onValueChange).not.toHaveBeenCalled();
  });
});

describe("NativeParagraphCell and NativeSectionHeader", () => {
  test("the paragraph clamps at numberOfLines and the header is a heading", () => {
    render(
      <>
        <NativeSectionHeader title="Postfächer" />
        <NativeParagraphCell text="Ein langer Text" numberOfLines={2} />
      </>,
    );
    screen.getByRole("heading", { name: "Postfächer" });
    expect(clampOf("Ein langer Text")).toContain("WebkitBoxOrient");
  });

  test("muted and footnote paragraphs take the secondary label colour, the footnote at 13 pt", () => {
    render(
      <NativeThemeProvider theme={COLORS}>
        <NativeParagraphCell text="Normal" />
        <NativeParagraphCell text="Gedämpft" variant="muted" />
        <NativeParagraphCell text="Fußnote" variant="footnote" />
      </NativeThemeProvider>,
    );
    const sizeOf = (text: string) => getComputedStyle(screen.getByText(text)).fontSize;
    const colorOf = (text: string) => getComputedStyle(screen.getByText(text)).color;
    expect(sizeOf("Normal")).toBe("17px");
    expect(sizeOf("Gedämpft")).toBe("17px");
    expect(colorOf("Gedämpft")).not.toBe(colorOf("Normal"));
    expect(sizeOf("Fußnote")).toBe("13px");
  });

  test("a clamp hides text only when the unclamped text needs more lines than allowed", () => {
    expect(isTruncatedAt(4, 3)).toBe(true);
    expect(isTruncatedAt(3, 3)).toBe(false);
  });

  test("the full line count comes from an invisible copy without a limit, only when truncation is watched", () => {
    const { rerender } = render(
      <NativeThemeProvider theme={COLORS}>
        <NativeParagraphCell text="Lang" numberOfLines={3} onTruncatedChange={noop} />
      </NativeThemeProvider>,
    );
    const probe = screen.getByTestId("paragraph-cell-measure");
    expect(probe.textContent).toBe("Lang");
    expect(probe.getAttribute("aria-hidden")).toBe("true");
    expect(getComputedStyle(probe).opacity).toBe("0");
    rerender(
      <NativeThemeProvider theme={COLORS}>
        <NativeParagraphCell text="Lang" numberOfLines={3} />
      </NativeThemeProvider>,
    );
    expect(screen.queryByTestId("paragraph-cell-measure")).toBeNull();
  });
});

function clampOf(text: string): string {
  const node = screen.getByText(text);
  return `${node.getAttribute("class")} ${node.getAttribute("style")}`;
}

describe("NativeMailRow", () => {
  const long = "x ".repeat(200);

  test("cuts the subject to one line and the preview to two", () => {
    render(
      <NativeMailRow
        title="Anna Beck"
        time="21:52"
        subject={`Betreff ${long}`}
        preview={`Vorschau ${long}`}
        onPress={noop}
      />,
    );
    // react-native-web: one line is a no-wrap cut, more lines a clamped box.
    const subject = clampOf(`Betreff ${long}`.trim());
    expect(subject).toContain("r-whiteSpace");
    expect(subject).not.toContain("WebkitBoxOrient");
    const preview = clampOf(`Vorschau ${long}`.trim());
    expect(preview).toContain("WebkitBoxOrient");
    expect(preview).not.toContain("r-whiteSpace");
  });

  test("the first mail row of a group has no rule, the next one and a lone row do", () => {
    const row = (title: string) => (
      <NativeMailRow title={title} time="21:52" subject="s" preview="p" onPress={noop} />
    );
    render(
      <>
        <NativeGroup>
          {row("Eins")}
          {row("Zwei")}
        </NativeGroup>
        {row("Drei")}
      </>,
    );
    const childCount = (title: string): number =>
      screen.getByTestId(`mail-row-${title}`).children.length;
    expect(childCount("Zwei")).toBe(childCount("Eins") + 1);
    expect(childCount("Drei")).toBe(childCount("Zwei"));
  });

  test("a symbol stands in for the avatar, and an avatar text wins over it", () => {
    const { rerender } = render(
      <NativeMailRow
        title="Meldung"
        time="21:52"
        subject="Heizung"
        preview="Kalt."
        symbol="doc"
        onPress={noop}
      />,
    );
    screen.getByTestId("mail-symbol");
    rerender(
      <NativeMailRow
        title="Meldung"
        time="21:52"
        subject="Heizung"
        preview="Kalt."
        symbol="doc"
        avatarText="AB"
        onPress={noop}
      />,
    );
    expect(screen.queryByTestId("mail-symbol")).toBeNull();
  });

  test("urgent is a dot, a flag a mark, and screen readers hear both", () => {
    render(
      <NativeMailRow
        title="Anna Beck"
        time="21:52"
        subject="Heizung"
        preview="Kalt."
        urgent="Dringend"
        flag="Absender unbestätigt"
        onPress={noop}
      />,
    );
    screen.getByTestId("mail-urgent");
    screen.getByTestId("mail-flag");
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe(
      "Dringend, Absender unbestätigt, Anna Beck, 21:52, Heizung, Kalt.",
    );
  });

  test("without an avatar there is no disc, and a tap opens the mail", async () => {
    const onPress = mock(() => {});
    render(
      <NativeMailRow
        title="Anna"
        time="1"
        subject="S"
        preview="P"
        onPress={onPress}
        ruled={false}
      />,
    );
    expect(screen.queryByText("AB")).toBeNull();
    await userEvent.setup().click(screen.getByRole("button"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test("swipe actions reach the system swipe row, two at most, a danger one second", () => {
    seen.length = 0;
    render(
      <NativeThemeProvider theme={COLORS}>
        <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
          <NativeMailRow
            title="Anna"
            time="1"
            subject="S"
            preview="P"
            onPress={noop}
            swipeActions={[
              { id: "later", label: "Später", tone: "warn", onPress: noop },
              { id: "delete", label: "Löschen", tone: "danger", onPress: noop },
              { id: "done", label: "Erledigt", tone: "ok", onPress: noop },
            ]}
          />
        </SystemControlsContext>
      </NativeThemeProvider>,
    );
    expect(seen.at(-1)).toEqual([`later:${COLORS.statusWarn}`, `delete:${COLORS.destructive}`]);
  });

  test("the hold menu lists the menu actions and runs the picked one", () => {
    const onPress = mock(() => {});
    picked.length = 0;
    render(
      <SystemControlsContext value={{ Menu: StandInMenu }}>
        <NativeMailRow
          title="Anna"
          time="1"
          subject="S"
          preview="P"
          onPress={noop}
          menuActions={[{ id: "done", title: "Erledigt", onPress }]}
        />
      </SystemControlsContext>,
    );
    expect(picked).toContain("done");
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe("pickSwipeActions for mail rows", () => {
  test("keeps the first and the danger action", () => {
    const action = (id: string, style?: "danger") => ({
      id,
      label: id,
      onTrigger: noop,
      ...(style !== undefined && { style }),
    });
    expect(
      pickSwipeActions([action("a"), action("b"), action("c", "danger")]).map((a) => a.id),
    ).toEqual(["a", "c"]);
  });
});
