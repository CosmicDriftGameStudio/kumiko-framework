import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { renderNative, StandInMenu, StandInSwipeRow } from "./native-test-utils.tsx";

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
const { pickSwipeActions } = await import("../row-swipe.tsx");

const noop = (): void => {};
const tap = (element: HTMLElement) => userEvent.setup({ pointerEventsCheck: 0 }).click(element);
const childCount = (testId: string): number => screen.getByTestId(testId).children.length;
const styleOf = (text: string) => getComputedStyle(screen.getByText(text));
function clampOf(text: string): string {
  const node = screen.getByText(text);
  return `${node.getAttribute("class")} ${node.getAttribute("style")}`;
}

type MailRowProps = Partial<ComponentProps<typeof NativeMailRow>>;
const mailRow = (props: MailRowProps = {}): ReactNode => (
  <NativeMailRow
    title="Anna Beck"
    time="21:52"
    subject="Heizung"
    preview="Kalt."
    onPress={noop}
    {...props}
  />
);

test.each([
  ["light", COLORS],
  ["dark", DARK_COLORS],
])("every cell renders with the %s palette", (_name, theme) => {
  renderNative(
    <>
      <NativeGroup title="Gruppe" footer="Fußzeile">
        <NativeCell title="Haus" value="Goethestraße" symbol="home" onPress={noop} />
        <NativeCell title="Offen" count={3} tone="bad" symbol="alert-triangle" onPress={noop} />
        <NativeValueCell label="Beleg" value="B-17" />
        <NativeButtonCell title="Antworten" onPress={noop} />
        <NativeTextCell value="" onChangeText={noop} placeholder="Was ist los?" multiline />
        <NativeStatusCell tone="warn" text="Keine Kostenobergrenze" subtitle="Bitte prüfen" />
      </NativeGroup>
      {mailRow({ avatarText: "AB" })}
      <NativeTitleSubtitle text="Stand 00:57" />
      <NativeContentUnavailable symbol="inbox" title="Nichts da" text="Alles erledigt." />
    </>,
    { theme },
  );
  const cells = ["Haus", "Goethestraße", "Beleg", "B-17", "Antworten", "Keine Kostenobergrenze"];
  const around = ["Gruppe", "Fußzeile", "Bitte prüfen", "Anna Beck", "Stand 00:57"];
  for (const text of [...cells, ...around, "Nichts da", "Alles erledigt."]) screen.getByText(text);
  screen.getByPlaceholderText("Was ist los?");
});

describe("cells of a group", () => {
  test("have a rule above every one but the first", () => {
    renderNative(
      <NativeGroup>
        <NativeCell title="Eins" onPress={noop} />
        <NativeCell title="Zwei" onPress={noop} />
        <NativeValueCell label="Drei" value="3" />
      </NativeGroup>,
    );
    expect(childCount("cell-Zwei")).toBe(childCount("cell-Eins") + 1);
    expect(childCount("value-cell-Drei")).toBe(3);
  });

  test("a value cell reads as one phrase, its long label leaves room for the value", () => {
    renderNative(<NativeValueCell label="A very long label" value="3" />);
    const cell = screen.getByTestId("value-cell-A very long label");
    expect(cell.getAttribute("aria-label")).toBe("A very long label, 3");
    expect(styleOf("A very long label")).toMatchObject({ flexShrink: "1", maxWidth: "60%" });
  });

  test("a cell runs onPress on a tap and names the count next to the title", async () => {
    const onPress = mock(() => {});
    renderNative(<NativeCell title="Offen" count={3} onPress={onPress} />);
    screen.getByText("3");
    await tap(screen.getByRole("button", { name: /Offen/ }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test.each([undefined, true])(
    "a disabled button (destructive: %p) takes no tap and tells screen readers so",
    async (destructive) => {
      const onPress = mock(() => {});
      const look = destructive ? { destructive } : {};
      renderNative(<NativeButtonCell title="Löschen" {...look} disabled onPress={onPress} />);
      await tap(screen.getByText("Löschen"));
      expect(onPress).not.toHaveBeenCalled();
      const button = screen.getByRole("button", { name: "Löschen" });
      expect(button.getAttribute("aria-disabled")).toBe("true");
    },
  );

  test("a text cell is named after its placeholder and hands on text, focus and ref", async () => {
    const onChangeText = mock((_text: string) => {});
    const onFocus = mock(() => {});
    const ref = mock((_input: unknown) => {});
    const field = { value: "", onChangeText, placeholder: "Titel", maxLength: 5, onFocus, ref };
    renderNative(<NativeTextCell {...field} />);
    const input = screen.getByLabelText("Titel");
    expect(input.getAttribute("maxlength")).toBe("5");
    await userEvent.setup().type(input, "a");
    expect(onChangeText).toHaveBeenCalledWith("a");
    expect(onFocus).toHaveBeenCalled();
    expect(ref).toHaveBeenCalledWith(input);
  });

  test("a tap on a switch row flips the value, a disabled one does not", async () => {
    const onValueChange = mock((_next: boolean) => {});
    const push = { title: "Push", onValueChange };
    const view = renderNative(<NativeSwitchCell {...push} subtitle="Bei Fristen" value={false} />);
    screen.getByText("Bei Fristen");
    await tap(screen.getByText("Push"));
    expect(onValueChange.mock.calls).toEqual([[true]]);
    view.update(<NativeSwitchCell {...push} value disabled />);
    await tap(screen.getByText("Push"));
    expect(onValueChange).toHaveBeenCalledTimes(1);
  });
});

describe("paragraphs", () => {
  test("clamp at numberOfLines, a section header is a heading", () => {
    renderNative(
      <>
        <NativeSectionHeader title="Postfächer" />
        <NativeParagraphCell text="Ein langer Text" numberOfLines={2} />
      </>,
    );
    screen.getByRole("heading", { name: "Postfächer" });
    expect(clampOf("Ein langer Text")).toContain("WebkitBoxOrient");
  });

  test("muted ones take the secondary label colour, footnotes 13 pt", () => {
    renderNative(
      <>
        <NativeParagraphCell text="Normal" />
        <NativeParagraphCell text="Gedämpft" variant="muted" />
        <NativeParagraphCell text="Fußnote" variant="footnote" />
      </>,
      { theme: COLORS },
    );
    const sizes = ["Normal", "Gedämpft", "Fußnote"].map((text) => styleOf(text).fontSize);
    expect(sizes).toEqual(["17px", "17px", "13px"]);
    expect(styleOf("Gedämpft").color).not.toBe(styleOf("Normal").color);
  });

  test("a clamp hides text only when the text needs more lines than allowed", () => {
    expect(isTruncatedAt(4, 3)).toBe(true);
    expect(isTruncatedAt(3, 3)).toBe(false);
  });

  test("an invisible copy counts all lines, only while truncation is watched", () => {
    const text = { text: "Lang", numberOfLines: 3 };
    const watched = <NativeParagraphCell {...text} onTruncatedChange={noop} />;
    const { update } = renderNative(watched, { theme: COLORS });
    const probe = screen.getByTestId("paragraph-cell-measure");
    expect(probe.textContent).toBe("Lang");
    expect(probe.getAttribute("aria-hidden")).toBe("true");
    expect(getComputedStyle(probe).opacity).toBe("0");
    update(<NativeParagraphCell {...text} />);
    expect(screen.queryByTestId("paragraph-cell-measure")).toBeNull();
  });
});

describe("a mail row", () => {
  test("cuts the subject to one line and the preview to two", () => {
    const long = "x ".repeat(200).trim();
    renderNative(mailRow({ subject: `Betreff ${long}`, preview: `Vorschau ${long}` }));
    // react-native-web: one line is a no-wrap cut, more lines a clamped box.
    const subject = clampOf(`Betreff ${long}`);
    expect(subject).toContain("r-whiteSpace");
    expect(subject).not.toContain("WebkitBoxOrient");
    const preview = clampOf(`Vorschau ${long}`);
    expect(preview).toContain("WebkitBoxOrient");
    expect(preview).not.toContain("r-whiteSpace");
  });

  test("the first one of a group has no rule, the next one and a lone one do", () => {
    renderNative(
      <>
        <NativeGroup>
          {mailRow({ title: "Eins" })}
          {mailRow({ title: "Zwei" })}
        </NativeGroup>
        {mailRow({ title: "Drei" })}
      </>,
    );
    expect(childCount("mail-row-Zwei")).toBe(childCount("mail-row-Eins") + 1);
    expect(childCount("mail-row-Drei")).toBe(childCount("mail-row-Zwei"));
  });

  test("a symbol stands in for the avatar, and an avatar text wins over it", () => {
    const { update } = renderNative(mailRow({ symbol: "doc" }));
    screen.getByTestId("mail-symbol");
    expect(screen.queryByText("AB")).toBeNull();
    update(mailRow({ symbol: "doc", avatarText: "AB" }));
    screen.getByText("AB");
    expect(screen.queryByTestId("mail-symbol")).toBeNull();
  });

  test("urgent is a dot, a flag a mark, and screen readers hear both", () => {
    renderNative(mailRow({ urgent: "Dringend", flag: "Absender unbestätigt" }));
    screen.getByTestId("mail-urgent");
    screen.getByTestId("mail-flag");
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe(
      "Dringend, Absender unbestätigt, Anna Beck, 21:52, Heizung, Kalt.",
    );
  });

  test("a tap opens the mail", async () => {
    const onPress = mock(() => {});
    renderNative(mailRow({ onPress, ruled: false }));
    await tap(screen.getByRole("button"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test("swipe actions reach the system swipe row, two at most, a danger one second", () => {
    const swipeRow = mock(StandInSwipeRow);
    const swipeActions = [
      { id: "later", label: "Später", tone: "warn", onPress: noop },
      { id: "delete", label: "Löschen", tone: "danger", onPress: noop },
      { id: "done", label: "Erledigt", tone: "ok", onPress: noop },
    ] as const;
    renderNative(mailRow({ swipeActions }), { theme: COLORS, controls: { SwipeRow: swipeRow } });
    expect(swipeRow.mock.lastCall?.[0].actions.map(({ id, fill }) => [id, fill])).toEqual([
      ["later", COLORS.statusWarn],
      ["delete", COLORS.destructive],
    ]);
  });

  test("the hold menu lists the menu actions and runs the picked one", async () => {
    const onPress = mock(() => {});
    const menuActions = [{ id: "done", title: "Erledigt", onPress }];
    renderNative(mailRow({ menuActions }), { controls: { Menu: StandInMenu } });
    await tap(screen.getByTestId("menu-done"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test("keeps the first and the danger action when there are more than two", () => {
    const action = (id: string) => ({ id, label: id, onTrigger: noop });
    const danger = { ...action("c"), style: "danger" } as const;
    const kept = pickSwipeActions([action("a"), action("b"), danger]);
    expect(kept.map(({ id }) => id)).toEqual(["a", "c"]);
  });
});
