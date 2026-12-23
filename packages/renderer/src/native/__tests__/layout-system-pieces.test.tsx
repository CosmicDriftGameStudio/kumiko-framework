import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { NativeTabs } = await import("../tabs.tsx");
const { NativeDrawer } = await import("../drawer.tsx");
const { NativeForm } = await import("../form.tsx");
const { NativeActionOverflowMenu } = await import("../action-overflow-menu.tsx");
const { NativePageHeader } = await import("../page-header.tsx");
const { NativeFillContainer, NativeStickyActionBar } = await import("../layout-containers.tsx");
const { SheetChromeContext } = await import("../sheet-chrome-context.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { useDrawerOmitsFormCancel } = await import("../../inside-drawer.ts");
type SystemControls = ComponentProps<typeof SystemControlsContext>["value"];

afterEach(cleanup);

function SheetStandIn({
  visible,
  title,
  children,
}: {
  readonly visible: boolean;
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  if (!visible) return null;
  return (
    <section aria-label={`sheet ${title}`}>
      <h1>{title}</h1>
      {children}
    </section>
  );
}

function inSheetChrome(node: ReactNode): ReactElement {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <SheetChromeContext value={SheetStandIn}>{node}</SheetChromeContext>
    </LocaleProvider>
  );
}

function withControls(controls: SystemControls, node: ReactNode): ReactElement {
  return <SystemControlsContext value={controls}>{inSheetChrome(node)}</SystemControlsContext>;
}

type MenuProps = ComponentProps<NonNullable<SystemControls["Menu"]>>;
type SegmentedProps = ComponentProps<NonNullable<SystemControls["SegmentedControl"]>>;

const recorded: {
  menuActions: MenuProps["actions"];
  menuPick: string;
  segments: Pick<SegmentedProps, "values" | "selectedIndex">[];
} = { menuActions: [], menuPick: "", segments: [] };

function RecordingMenu({ actions, onPick, children }: MenuProps): ReactNode {
  recorded.menuActions = actions;
  return (
    <div>
      <button type="button" data-testid="pick" onClick={() => onPick(recorded.menuPick)} />
      {children}
    </div>
  );
}

function RecordingSegmentedControl({ values, selectedIndex, onChange }: SegmentedProps): ReactNode {
  recorded.segments.push({ values, selectedIndex });
  return (
    <button type="button" data-testid="seg" onClick={() => onChange(1)}>
      segments
    </button>
  );
}

const TWO_TABS = [
  { id: "a", label: "Alpha" },
  { id: "b", label: "Beta", count: 3 },
];
const SIX_TABS = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, label: `Tab ${id}` }));

describe("NativeTabs", () => {
  test("up to four tabs draw segments and a press selects the tab", () => {
    const onSelect = mock((_id: string) => {});
    render(<NativeTabs items={TWO_TABS} activeId="a" onSelect={onSelect} />);
    expect(screen.getByRole("tab", { name: "Alpha" }).getAttribute("aria-selected")).toBe("true");
    screen.getByRole("tab", { name: "Beta (3)" }).click();
    expect(onSelect).toHaveBeenCalledWith("b");
  });

  test("the system segmented control gets the labels, the selection and maps the index back", () => {
    const onSelect = mock((_id: string) => {});
    recorded.segments = [];
    render(
      withControls(
        { SegmentedControl: RecordingSegmentedControl },
        <NativeTabs items={TWO_TABS} activeId="a" onSelect={onSelect} />,
      ),
    );
    expect(recorded.segments[0]).toEqual({ values: ["Alpha", "Beta (3)"], selectedIndex: 0 });
    screen.getByTestId("seg").click();
    expect(onSelect).toHaveBeenCalledWith("b");
  });

  test("more than four tabs show the current one and pick from a sheet without a system menu", async () => {
    const onSelect = mock((_id: string) => {});
    render(inSheetChrome(<NativeTabs items={SIX_TABS} activeId="c" onSelect={onSelect} />));
    expect(screen.queryByRole("tab")).toBeNull();
    screen.getByRole("button", { name: "Tab c" }).click();
    (await screen.findByRole("option", { name: "Tab e" })).click();
    expect(onSelect).toHaveBeenCalledWith("e");
  });

  test("more than four tabs with a system menu offer every tab and check the current one", () => {
    const onSelect = mock((_id: string) => {});
    recorded.menuPick = "f";
    render(
      withControls(
        { Menu: RecordingMenu },
        <NativeTabs items={SIX_TABS} activeId="c" onSelect={onSelect} />,
      ),
    );
    const offered = recorded.menuActions;
    expect(offered.map((action) => action.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(offered.filter((action) => action.checked === true).map((a) => a.id)).toEqual(["c"]);
    screen.getByTestId("pick").click();
    expect(onSelect).toHaveBeenCalledWith("f");
  });
});

function CancelProbe() {
  return <span>{useDrawerOmitsFormCancel() ? "ohne Abbrechen" : "mit Abbrechen"}</span>;
}

describe("NativeDrawer", () => {
  test("tells the forms inside it to leave out their Cancel button", () => {
    render(
      inSheetChrome(
        <NativeDrawer open onOpenChange={() => {}} title="Details">
          <CancelProbe />
        </NativeDrawer>,
      ),
    );
    screen.getByText("ohne Abbrechen");
  });

  test("shows title, subtitle and content while open and closes through onOpenChange", () => {
    const onOpenChange = mock((_open: boolean) => {});
    const { rerender } = render(
      inSheetChrome(
        <NativeDrawer open onOpenChange={onOpenChange} title="Details" subtitle="Vorgang 7">
          <span>Inhalt</span>
        </NativeDrawer>,
      ),
    );
    screen.getByRole("heading", { name: "Details" });
    screen.getByText("Vorgang 7");
    screen.getByText("Inhalt");
    rerender(
      inSheetChrome(
        <NativeDrawer open={false} onOpenChange={onOpenChange} title="Details">
          <span>Inhalt</span>
        </NativeDrawer>,
      ),
    );
    expect(screen.queryByText("Inhalt")).toBeNull();
  });
});

describe("NativeDrawer titles", () => {
  test("a form heading equal to the drawer title is not drawn a second time", () => {
    render(
      inSheetChrome(
        <NativeDrawer open onOpenChange={() => {}} title="Miete anpassen">
          <NativeForm onSubmit={() => {}} title="Miete anpassen">
            <span>Feld</span>
          </NativeForm>
        </NativeDrawer>,
      ),
    );
    expect(screen.getAllByRole("heading", { name: "Miete anpassen" })).toHaveLength(1);
    screen.getByText("Feld");
  });
});

describe("NativeActionOverflowMenu", () => {
  const onEdit = mock(() => {});
  const onDelete = mock(() => {});
  const items = [
    { id: "edit", label: "Bearbeiten", onSelect: onEdit },
    { id: "delete", label: "Löschen", variant: "danger" as const, onSelect: onDelete },
  ];

  test("the system menu marks destructive actions and runs the picked one", () => {
    recorded.menuPick = "delete";
    render(
      withControls(
        { Menu: RecordingMenu },
        <NativeActionOverflowMenu items={items} label="Mehr" />,
      ),
    );
    const offered = recorded.menuActions;
    expect(offered.map((a) => [a.id, a.destructive])).toEqual([
      ["edit", false],
      ["delete", true],
    ]);
    screen.getByRole("button", { name: "Mehr" });
    screen.getByTestId("pick").click();
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
  });

  test("without a menu binding the trigger opens a sheet listing the actions", async () => {
    onEdit.mockClear();
    render(inSheetChrome(<NativeActionOverflowMenu items={items} label="Mehr" />));
    expect(screen.queryByText("Bearbeiten")).toBeNull();
    screen.getByRole("button", { name: "Mehr" }).click();
    (await screen.findByText("Bearbeiten")).click();
    expect(onEdit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText("Löschen")).toBeNull());
  });
});

describe("NativePageHeader", () => {
  test("shows the title with subtitle-like record title and actions", () => {
    render(
      <NativePageHeader
        title="Mieter"
        recordTitle="Haus 3"
        actions={<button type="button">Neu</button>}
      />,
    );
    screen.getByRole("heading", { name: "Mieter" });
    screen.getByText("Haus 3");
    screen.getByRole("button", { name: "Neu" });
  });

  test("leaves out a title the navigation bar already shows", () => {
    render(
      <ScreenTitleContext value="mieter">
        <NativePageHeader title="Mieter" actions={<button type="button">Neu</button>} />
      </ScreenTitleContext>,
    );
    expect(screen.queryByRole("heading")).toBeNull();
    screen.getByRole("button", { name: "Neu" });
  });
});

describe("layout containers", () => {
  test("the fill container renders its children and carries the test id", () => {
    render(
      <NativeFillContainer grow testId="fill">
        <span>drin</span>
      </NativeFillContainer>,
    );
    expect(screen.getByTestId("fill").textContent).toBe("drin");
  });

  test("a bare string child gets its own text element instead of sitting in the view", () => {
    render(<NativeFillContainer testId="fill">Max Nachmieter</NativeFillContainer>);
    expect(screen.getByText("Max Nachmieter")).not.toBe(screen.getByTestId("fill"));
  });

  test("the sticky bar pads for the bottom inset and its back control fires onBack", () => {
    const onBack = mock(() => {});
    render(
      <NativeStickyActionBar testId="bar" back={{ onBack, label: "Zurück" }}>
        <button type="button">Weiter</button>
      </NativeStickyActionBar>,
    );
    expect(screen.getByTestId("bar").style.paddingBottom).toBe("20px");
    screen.getByRole("button", { name: "Weiter" });
    screen.getByRole("button", { name: "Zurück" }).click();
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
