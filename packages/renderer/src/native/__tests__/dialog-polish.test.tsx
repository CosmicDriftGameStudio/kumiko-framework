import { afterEach, describe, expect, test } from "bun:test";
import type { ReactElement, ReactNode } from "react";
import type { ListColumnViewModel } from "../../headless/index.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import type { RowDetail } from "../row-detail-store.ts";
import type { SystemSwipeAction } from "../system-controls.ts";

await import("../test-setup/react-native-web-alias.ts");
const { NativeGrid, NativeGridCell } = await import("../grid.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { NativeForm, NativeSection } = await import("../form.tsx");
const { NativeButton } = await import("../button.tsx");
const { RowDetailView } = await import("../row-detail.tsx");
const { RowSwipe } = await import("../row-swipe.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { SheetHeaderContext } = await import("../sheet-header-context.ts");
const { detailText } = await import("../data-table-text.ts");
const { COLORS } = await import("../palette.ts");

afterEach(cleanup);

const noop = (): void => {};
const translate = ((key: string) => key) as Parameters<typeof detailText>[3];

const seen: (readonly SystemSwipeAction[])[] = [];
const seenFill: { rest: string; swiped: string }[] = [];
function StandInSwipeRow({
  actions,
  fill,
  children,
}: {
  readonly actions: readonly SystemSwipeAction[];
  readonly fill: { readonly rest: string; readonly swiped: string };
  readonly children: ReactNode;
}): ReactNode {
  seen.push(actions);
  seenFill.push(fill);
  return (
    <>
      {actions.map((action) => (
        <span key={action.id}>{action.icon}</span>
      ))}
      {children}
    </>
  );
}

function StandInSymbol({
  name,
  size,
  color,
}: {
  readonly name: string;
  readonly size: number;
  readonly color: string;
}): ReactNode {
  return <i data-testid={`symbol-${name}`} data-size={size} data-color={color} />;
}

describe("swipe capsules", () => {
  const row = { id: "1", values: { id: "1" } };
  const swipeOf = (
    actions: Parameters<typeof RowSwipe>[0]["actions"],
  ): readonly SystemSwipeAction[] => {
    seen.length = 0;
    seenFill.length = 0;
    render(
      <SystemControlsContext value={{ SwipeRow: StandInSwipeRow }}>
        <RowSwipe row={row} actions={actions}>
          <span />
        </RowSwipe>
      </SystemControlsContext>,
    );
    return seen[0] ?? [];
  };

  test("an action that is disabled for the row is not offered", () => {
    const offered = swipeOf([
      { id: "a", label: "A", onTrigger: noop },
      { id: "closed", label: "Schließen", isDisabled: () => true, onTrigger: noop },
    ]);
    expect(offered.map((action) => action.id)).toEqual(["a"]);
  });

  test("an action with an icon carries its symbol in the capsule's text color", () => {
    seen.length = 0;
    render(
      <SystemControlsContext value={{ SwipeRow: StandInSwipeRow, Symbol: StandInSymbol }}>
        <RowSwipe
          row={row}
          actions={[{ id: "fix", label: "Beheben", icon: "check", onTrigger: noop }]}
        >
          <span />
        </RowSwipe>
      </SystemControlsContext>,
    );
    expect(screen.getByTestId("symbol-check").getAttribute("data-color")).toBe(
      COLORS.primaryForeground,
    );
  });

  test("a destructive action is red, the right-most other one primary, any further one neutral grey", () => {
    const danger = swipeOf([
      { id: "a", label: "A", onTrigger: noop },
      { id: "d", label: "D", style: "danger", onTrigger: noop },
    ]);
    expect(danger.map((action) => [action.id, action.fill, action.text])).toEqual([
      ["a", COLORS.primary, COLORS.primaryForeground],
      ["d", COLORS.destructive, COLORS.destructiveForeground],
    ]);
    const plain = swipeOf([
      { id: "a", label: "A", onTrigger: noop },
      { id: "b", label: "B", onTrigger: noop },
    ]);
    expect(plain.map((action) => [action.id, action.fill, action.text])).toEqual([
      ["a", COLORS.primary, COLORS.primaryForeground],
      ["b", COLORS.mutedForeground, COLORS.background],
    ]);
    expect(seenFill[0]).toEqual({ rest: COLORS.background, swiped: COLORS.borderStrong });
  });
});

describe("detail page actions", () => {
  const detail: RowDetail = {
    title: "Vorfall",
    row: { id: "1", values: { id: "1" } },
    entries: [],
    actions: [
      { id: "fix", label: "Beheben", icon: "check", onTrigger: noop },
      { id: "plain", label: "Ohne Icon", onTrigger: noop },
    ],
  };

  test("an action with an icon gets the symbol in its text color, one without gets none", () => {
    render(
      <SystemControlsContext value={{ Symbol: StandInSymbol }}>
        <RowDetailView detail={detail} onActionDone={noop} />
      </SystemControlsContext>,
    );
    const symbol = screen.getByTestId("symbol-check");
    expect(symbol.getAttribute("data-size")).toBe("20");
    expect(symbol.getAttribute("data-color")).toBe(COLORS.primary);
    expect(screen.getAllByTestId(/^symbol-/)).toHaveLength(1);
  });

  test("without the symbol control the action is its text alone", () => {
    render(<RowDetailView detail={detail} onActionDone={noop} />);
    expect(screen.queryByTestId("symbol-check")).toBeNull();
    screen.getByText("Beheben");
  });
});

describe("detail value of a timestamp", () => {
  const column: ListColumnViewModel = {
    field: "at",
    label: "Zeit",
    type: "timestamp",
    sortable: false,
  };
  const now = new Date(2026, 11, 6, 15, 0).getTime();
  const rowAt = (at: Date) => ({ id: "1", values: { id: "1", at: at.toISOString() } });

  test("a time from today reads with the locale's word for today", () => {
    expect(detailText(rowAt(new Date(2026, 11, 6, 10, 58)), column, "de", translate, now)).toBe(
      "kumiko.timeline.today, 10:58",
    );
  });

  test("another day keeps the full date", () => {
    const text = detailText(rowAt(new Date(2026, 11, 5, 10, 58)), column, "de", translate, now);
    expect(text).not.toContain("kumiko.timeline.today");
    expect(text).toContain("2026");
  });
});

describe("section heading that repeats the sheet", () => {
  const mainAction = <NativeButton type="submit">Beheben</NativeButton>;
  const sheet = (title: string, section: string): ReactElement => (
    <SheetHeaderContext value={{ set: noop }}>
      <ScreenTitleContext value={title}>
        <NativeForm onSubmit={noop} actions={mainAction}>
          <NativeSection title={section}>
            <span>Inhalt</span>
          </NativeSection>
        </NativeForm>
      </ScreenTitleContext>
    </SheetHeaderContext>
  );

  test("a heading equal to the sheet title or the main action is left out, any other stays", () => {
    const same = render(sheet("Vorfall beheben", "VORFALL BEHEBEN"));
    expect(same.queryByText("VORFALL BEHEBEN")).toBeNull();
    same.unmount();
    const action = render(sheet("Vorfall beheben", " beheben "));
    expect(action.queryByText("beheben")).toBeNull();
    action.unmount();
    render(sheet("Vorfall beheben", "Details"));
    screen.getByText("Details");
  });
});

describe("one-line fields in neighbouring cells", () => {
  const issue = { path: "b", code: "required", i18nKey: "test.required" } as const;
  const line = (id: string, label: string, extra: Record<string, unknown> = {}): ReactElement => (
    <NativeGridCell>
      <NativeField id={id} label={label} testId={`field-${id}`} {...extra}>
        <NativeInput kind="text" id={id} name={id} value="" onChange={noop} />
      </NativeField>
    </NativeGridCell>
  );
  const area = (id: string): ReactElement => (
    <NativeGridCell>
      <NativeField id={id} label="Notiz">
        <NativeInput kind="textarea" id={id} name={id} value="" onChange={noop} />
      </NativeField>
    </NativeGridCell>
  );
  const before = (a: Element, b: Element): boolean =>
    (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  test("errors and the last row's hint stand under the whole group, errors first", () => {
    render(
      <NativeGrid columns={1}>
        {line("a", "Eins", { issues: [issue] })}
        {line("b", "Zwei", { description: "Hinweis zwei" })}
      </NativeGrid>,
    );
    const second = screen.getByRole("textbox", { name: "Zwei" });
    const errors = screen.getByRole("alert");
    expect(before(second, errors)).toBe(true);
    expect(before(errors, screen.getByText("Hinweis zwei"))).toBe(true);
  });

  test("a row with a hint ends its group, so the hint stays right under that row", () => {
    render(
      <NativeGrid columns={1}>
        {line("a", "Eins", { description: "Hinweis eins" })}
        {line("b", "Zwei")}
      </NativeGrid>,
    );
    expect(
      before(screen.getByText("Hinweis eins"), screen.getByRole("textbox", { name: "Zwei" })),
    ).toBe(true);
  });

  test("when every row has a hint they share one card and each hint is its row's subtitle", () => {
    render(
      <NativeGrid columns={1}>
        {line("a", "Eins", { description: "Hinweis eins" })}
        {line("b", "Zwei", { description: "Hinweis zwei" })}
      </NativeGrid>,
    );
    const first = screen.getByTestId("field-a-subtitle");
    expect(first.textContent).toBe("Hinweis eins");
    expect(screen.getByTestId("field-b-subtitle").textContent).toBe("Hinweis zwei");
    expect(screen.getAllByText("Hinweis eins")).toHaveLength(1);
    expect(
      before(screen.getByRole("textbox", { name: "Eins" }), first) &&
        before(first, screen.getByRole("textbox", { name: "Zwei" })),
    ).toBe(true);
  });

  test("a multi-line field splits the group, so the first hint stays right under the first row", () => {
    render(
      <NativeGrid columns={1}>
        {line("a", "Eins", { description: "Hinweis eins" })}
        {area("n")}
        {line("b", "Zwei")}
      </NativeGrid>,
    );
    expect(
      before(screen.getByText("Hinweis eins"), screen.getByRole("textbox", { name: "Notiz" })),
    ).toBe(true);
  });

  test("a field alone keeps its hint and error right under it", () => {
    render(
      <NativeGrid columns={1}>
        {line("b", "Zwei", { description: "Nur ich", issues: [issue] })}
      </NativeGrid>,
    );
    expect(before(screen.getByText("Nur ich"), screen.getByRole("alert"))).toBe(true);
  });
});
