import { describe, expect, test } from "bun:test";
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
import { render, screen } from "./test-utils.tsx";

const { Button, Card, DataTable, FillContainer, Grid, GridCell, Input, Tabs } = defaultPrimitives;

describe("sticky actions column surface", () => {
  const columns = [{ field: "title", label: "Title", type: "string", sortable: false }] as const;
  const rows = [{ id: "r1", values: { title: "Alpha" } }];

  test("the actions cell paints the surface the table sits on, not the page background", () => {
    render(
      <DataTable
        columns={columns}
        rows={rows}
        testId="t"
        rowActions={[{ id: "open", label: "Open", onTrigger: () => {} }]}
        rowActionMode="inline"
      />,
    );
    const cell = screen.getByTestId("row-r1-action-open").closest("td");
    expect(cell?.className).toContain("md:bg-[var(--table-surface,var(--color-background))]");
    expect(cell?.className).not.toContain("md:bg-background");
  });

  test("a card declares itself as the table surface", () => {
    render(
      <Card testId="surface-card" slots={{ title: "Values" }}>
        <span>body</span>
      </Card>,
    );
    expect(screen.getByTestId("surface-card").className).toContain(
      "[--table-surface:var(--color-card)]",
    );
  });
});

describe("drawer field width", () => {
  test("a text field cell fills the drawer instead of the 15rem flow width", () => {
    render(
      <DrawerBodyContext.Provider value={true}>
        <Grid columns={1} flow testId="grid">
          <GridCell width="text">
            <span data-testid="cell-content">x</span>
          </GridCell>
        </Grid>
      </DrawerBodyContext.Provider>,
    );
    const cell = screen.getByTestId("cell-content").parentElement;
    expect(cell?.className).toContain("w-full");
    expect(cell?.className).not.toContain("sm:w-60");
  });
});

describe("pressed chips", () => {
  test("a chosen chip keeps its fill on hover", () => {
    render(
      <Button variant="secondary" pressed className={choiceChipClass(true)} testId="chip">
        Chosen
      </Button>,
    );
    const chip = screen.getByTestId("chip");
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(chip.className).toContain("hover:bg-primary/10");
    expect(chip.className).not.toContain("hover:bg-accent");
  });
});

describe("record blocks inside the screen-form column", () => {
  test("a record block insets itself on its own and leaves it to the form column", () => {
    const { unmount } = render(
      <InsetContainer FillContainer={FillContainer} className="pt-2">
        <span data-testid="alone">x</span>
      </InsetContainer>,
    );
    expect(screen.getByTestId("alone").parentElement?.className).toContain("px-6");
    unmount();
    render(
      <InsideScreenFormColumnContext.Provider value={true}>
        <InsetContainer FillContainer={FillContainer} className="pt-2">
          <span data-testid="inside">x</span>
        </InsetContainer>
      </InsideScreenFormColumnContext.Provider>,
    );
    const inside = screen.getByTestId("inside").parentElement;
    expect(inside?.className).not.toContain("px-6");
    expect(inside?.className).toContain("pt-2");
  });

  test("the tab strip sits on the column edge inside the form column", () => {
    const items = [{ id: "a", label: "A" }];
    const { unmount } = render(
      <Tabs items={items} activeId="a" onSelect={() => {}} testId="tabs" />,
    );
    expect(screen.getByRole("tablist").parentElement?.className).toContain("@lg:px-6");
    unmount();
    render(
      <InsideScreenFormColumnContext.Provider value={true}>
        <Tabs items={items} activeId="a" onSelect={() => {}} testId="tabs" />
      </InsideScreenFormColumnContext.Provider>,
    );
    const scroller = screen.getByRole("tablist").parentElement;
    expect(scroller?.className).toContain("px-0");
    expect(scroller?.className).not.toContain("@lg:px-6");
  });
});

describe("radio cards", () => {
  test("an unchosen card uses the card surface, the chosen one the primary tint", () => {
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
    const card = screen.getByTestId("radio-list-tier-b").closest("label");
    expect(card?.className).toContain("bg-card");
    expect(card?.className).not.toContain(" bg-background");
    expect(card?.className).toContain("has-[:checked]:bg-primary/5");
  });
});

describe("disabled menu items", () => {
  test("a disabled danger item goes grey like any disabled item", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuContent>
          <DropdownMenuItem disabled className="text-destructive" data-testid="danger">
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const item = screen.getByTestId("danger");
    expect(item.hasAttribute("data-disabled")).toBe(true);
    expect(item.className).toContain("data-[disabled]:text-muted-foreground");
  });
});
