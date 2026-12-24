import { expect, test } from "bun:test";
import type { ReactElement, ReactNode } from "react";
import { InsetContainer } from "../../app/inset-container.tsx";
import { choiceChipClass } from "../../components/choice-chip-class.ts";
import { InsideScreenFormColumnContext } from "../../inside-screen-form-column-context.ts";
import { DrawerBodyContext } from "../primitives/contexts.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../primitives/dropdown-menu.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { classesOf } from "./_primitives-helpers.tsx";
import { mountTable } from "./_table-stage.tsx";
import { render, restoreViewportWidthAfterEach, screen } from "./test-utils.tsx";

restoreViewportWidthAfterEach();

const { Button, Card, FillContainer, Grid, GridCell, Input, Tabs } = defaultPrimitives;

function InFormColumn({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <InsideScreenFormColumnContext.Provider value={true}>
      {children}
    </InsideScreenFormColumnContext.Provider>
  );
}

const classesAround = (element: Element) => [...(element.parentElement?.classList ?? [])];

test("the sticky actions cell paints the surface the table sits on, not the page", () => {
  mountTable({
    rowActions: [{ id: "open", label: "Open", onTrigger: () => {} }],
    rowActionMode: "inline",
  });
  const cell = screen.getByTestId("row-r1-action-open").closest("td");
  expect(cell?.className).toContain("md:bg-[var(--table-surface,var(--color-background))]");
  expect(cell?.className).not.toContain("md:bg-background");
});

test("a card declares itself as the table surface", () => {
  render(
    <Card testId="card" slots={{ title: "Values" }}>
      <span>body</span>
    </Card>,
  );
  expect(classesOf("card")).toContain("[--table-surface:var(--color-card)]");
});

test("a text field cell fills the drawer instead of the 15rem flow width", () => {
  render(
    <DrawerBodyContext.Provider value={true}>
      <Grid columns={1} flow testId="grid">
        <GridCell width="text">field</GridCell>
      </Grid>
    </DrawerBodyContext.Provider>,
  );
  const cell = [...screen.getByText("field").classList];
  expect(cell).toContain("w-full");
  expect(cell).not.toContain("sm:w-60");
});

test("a chosen chip keeps its fill on hover", () => {
  render(
    <Button variant="secondary" pressed className={choiceChipClass(true)} testId="chip">
      Chosen
    </Button>,
  );
  expect(screen.getByTestId("chip").getAttribute("aria-pressed")).toBe("true");
  expect(classesOf("chip")).toContain("hover:bg-primary/10");
  expect(screen.getByTestId("chip").className).not.toContain("hover:bg-accent");
});

const recordBlock = (
  <InsetContainer FillContainer={FillContainer} className="pt-2">
    <span role="note">x</span>
  </InsetContainer>
);
const tabStrip = <Tabs items={[{ id: "a", label: "A" }]} activeId="a" onSelect={() => {}} />;

test.each<[string, ReactElement, string, string, string[]]>([
  ["a record block", recordBlock, "note", "px-6", ["pt-2"]],
  ["the tab strip", tabStrip, "tablist", "@lg:px-6", ["px-0"]],
])(
  "%s insets itself, inside the screen-form column the column does",
  (_what, block, role, inset, rest) => {
    const { unmount } = render(block);
    expect(classesAround(screen.getByRole(role))).toContain(inset);
    unmount();
    render(<InFormColumn>{block}</InFormColumn>);
    const inside = classesAround(screen.getByRole(role));
    expect(inside).not.toContain(inset);
    expect(inside).toEqual(expect.arrayContaining(rest));
  },
);

test("an unchosen radio card uses the card surface, the chosen one the primary tint", () => {
  render(
    <Input
      kind="select"
      id="tier"
      name="tier"
      value="a"
      onChange={() => {}}
      options={[
        { value: "a", label: "A" },
        { value: "b", label: "B" },
      ]}
      radioVariant="card"
    />,
  );
  const card = [...(screen.getByTestId("radio-list-tier-b").closest("label")?.classList ?? [])];
  expect(card).toEqual(expect.arrayContaining(["bg-card", "has-[:checked]:bg-primary/5"]));
  expect(card).not.toContain("bg-background");
});

test("a disabled danger menu item goes grey like any disabled item", () => {
  render(
    <DropdownMenu open>
      <DropdownMenuContent>
        <DropdownMenuItem disabled className="text-destructive" data-testid="danger">
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  expect(screen.getByTestId("danger").hasAttribute("data-disabled")).toBe(true);
  expect(classesOf("danger")).toContain("data-[disabled]:text-muted-foreground");
});
