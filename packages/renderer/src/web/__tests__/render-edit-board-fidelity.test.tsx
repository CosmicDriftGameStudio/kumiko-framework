import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentProps, ReactNode } from "react";
import { DispatcherProvider, InsideDrawerProvider, RenderEdit } from "../../index.ts";
import { PageHeaderSlotProvider, usePageHeaderSlot } from "../layout/page-header-slot.tsx";
import { DrawerBodyContext } from "../primitives/contexts.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { createMockDispatcher, fireEvent, render, screen, waitFor, within } from "./test-utils.tsx";

const { Form, Section, Grid, GridCell } = defaultPrimitives;

function entity(fields: Record<string, object>): EntityDefinition {
  return { fields } as unknown as EntityDefinition;
}

const price = { type: "number", required: true };
const allRequiredEntity = entity({ price, reason: { type: "text", required: true } });
const mixedEntity = entity({
  price,
  reason: { type: "text" },
  notes: { type: "text", multiline: true },
});

function editScreen(fields: readonly string[]): EntityEditScreenDefinition {
  return {
    id: "orders:screen:order-edit",
    type: "entityEdit",
    entity: "order",
    layout: { sections: [{ columns: 2, fields: [...fields] }] },
  };
}

function wizardScreen(description?: string): EntityEditScreenDefinition {
  return {
    id: "orders:screen:order-wizard",
    type: "entityEdit",
    entity: "order",
    ...(description !== undefined && { description }),
    layout: {
      mode: "wizard",
      sections: [
        { title: "One", fields: ["price"] },
        { title: "Two", fields: ["reason"] },
      ],
    },
  };
}

const describedScreen = {
  ...editScreen(["price", "reason"]),
  description: "Each owner gets a mail.",
};

type EditProps = Partial<ComponentProps<typeof RenderEdit>>;

function renderEdit(props: EditProps = {}, dispatcher = createMockDispatcher({})) {
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <RenderEdit
        screen={editScreen(["price", "reason"])}
        entity={allRequiredEntity}
        featureName="orders"
        initial={{}}
        writeCommand="order:create"
        {...props}
      />
    </DispatcherProvider>,
  );
}

function renderInShellHeader(props: EditProps) {
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({})}>
      <PageHeaderSlotProvider>
        <ActionsHost />
        <RenderEdit
          screen={editScreen(["price", "reason"])}
          entity={allRequiredEntity}
          featureName="orders"
          initial={{}}
          writeCommand="order:update"
          fillScreenHeight
          {...props}
        />
      </PageHeaderSlotProvider>
    </DispatcherProvider>,
  );
}

type CellWidth = ComponentProps<typeof GridCell>["width"];

function renderFlowGrid(...widths: CellWidth[]) {
  render(
    <Grid columns={2} flow testId="g">
      {widths.map((width) => (
        <GridCell key={width} width={width}>
          <span />
        </GridCell>
      ))}
    </Grid>,
  );
  const grid = screen.getByTestId("g");
  return { grid, cells: Array.from(grid.children) };
}

const hint = () => screen.queryByTestId("render-edit-all-required-hint");
const fieldText = (name: string) => screen.getByTestId(`field-${name}`).textContent;

describe("RenderEdit board fidelity", () => {
  test("all fields required: one hint replaces the per-field stars but inputs stay required", () => {
    renderEdit();
    screen.getByTestId("render-edit-all-required-hint");
    expect(fieldText("price")).not.toContain("*");
    expect(screen.getByLabelText(/price/i).getAttribute("aria-required")).toBe("true");
  });

  test("layout.allRequiredHint false drops the hint and gives each field its own star", () => {
    const base = editScreen(["price", "reason"]);
    renderEdit({ screen: { ...base, layout: { ...base.layout, allRequiredHint: false } } });
    expect(hint()).toBeNull();
    expect(fieldText("price")).toContain("*");
    expect(fieldText("reason")).toContain("*");
  });

  test("mixed required and optional fields keep the stars and show no hint", () => {
    renderEdit({ entity: mixedEntity });
    expect(hint()).toBeNull();
    expect(fieldText("price")).toContain("*");
  });

  test("all-required hint needs at least two shown fields; a lone field keeps its own mark", () => {
    renderEdit({ entity: entity({ price }), screen: editScreen(["price"]) });
    expect(hint()).toBeNull();
    expect(fieldText("price")).toContain("*");
  });

  test("a read-only field next to one required field does not count: no hint, the field keeps its star", () => {
    const text = { type: "text", required: true };
    renderEdit({
      entity: entity({ code: text, name: text }),
      screen: {
        ...editScreen([]),
        layout: { sections: [{ fields: [{ field: "code", readOnly: true }, "name"] }] },
      },
    });
    expect(hint()).toBeNull();
    expect(fieldText("name")).toContain("*");
  });

  const accepted = { type: "boolean", required: true };

  test("a required boolean shows no required mark and does not block the all-required hint", () => {
    renderEdit({ entity: entity({ accepted, price }), screen: editScreen(["accepted", "price"]) });
    screen.getByTestId("render-edit-all-required-hint");
    expect(screen.getByTestId("field-accepted").querySelector("[data-required]")).toBeNull();
  });

  test("a required boolean next to optional fields still shows no required mark", () => {
    renderEdit({
      entity: entity({ accepted, reason: { type: "text" } }),
      screen: editScreen(["accepted", "reason"]),
    });
    expect(hint()).toBeNull();
    expect(screen.getByTestId("field-accepted").querySelector("[data-required]")).toBeNull();
  });

  test("flow grid cells take their width from the field type", () => {
    const [numberCell, fullCell] = renderFlowGrid("number", "full").cells;
    expect(numberCell?.className).toContain("min-w-24");
    // Grows to its label row (label plus changed marker) instead of a fixed
    // width that lets the label spill into the neighbouring cell.
    expect(numberCell?.className).toContain("w-fit");
    expect(numberCell?.className).not.toMatch(/(^|\s)w-24(\s|$)/);
    expect(fullCell?.className).toContain("w-full");
  });

  test("in the shell header slot, Delete and Copy link move into the header menu and out of the footer", async () => {
    renderInShellHeader({ onDelete: () => {}, onCopyLink: () => {} });
    expect(screen.queryByTestId("render-edit-delete")).toBeNull();
    expect(screen.queryByTestId("render-edit-copy-link")).toBeNull();
    fireEvent.pointerDown(screen.getByTestId("render-edit-header-menu"), { button: 0 });
    fireEvent.click(screen.getByTestId("render-edit-header-menu"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);
  });

  test("in the shell header slot, the description and the all-required hint share one intro box", () => {
    renderInShellHeader({ screen: describedScreen });
    const intro = screen.getByTestId("render-edit-intro");
    expect(intro.textContent).toContain("Each owner gets a mail.");
    within(intro).getByTestId("render-edit-all-required-hint");
    expect(screen.getAllByTestId("render-edit-all-required-hint")).toHaveLength(1);
    expect(screen.queryByTestId("render-edit-form-subtitle")).toBeNull();
  });

  test("in the shell header slot without an all-required entity, the intro box holds the description only", () => {
    renderInShellHeader({ screen: describedScreen, entity: mixedEntity });
    expect(screen.getByTestId("render-edit-intro").textContent).toContain(
      "Each owner gets a mail.",
    );
    expect(hint()).toBeNull();
  });

  test("without a shell header slot the description stays a form subtitle, no intro box", () => {
    renderEdit({ screen: describedScreen, writeCommand: "order:update" });
    expect(screen.queryByTestId("render-edit-intro")).toBeNull();
    expect(screen.getByTestId("render-edit-form-subtitle").textContent).toContain(
      "Each owner gets a mail.",
    );
  });

  test("a wizard with a step rail shows no intro box for its description", () => {
    renderInShellHeader({ screen: wizardScreen("Each owner gets a mail.") });
    screen.getByTestId("render-edit-wizard-steps");
    expect(screen.queryByTestId("render-edit-intro")).toBeNull();
  });

  test("wizard footer: Back and Next carry chevrons, Delete and Cancel stay out of the footer", () => {
    renderInShellHeader({
      screen: wizardScreen(),
      initial: { price: 1, reason: "x" },
      onDelete: () => {},
      onCancel: () => {},
    });
    fireEvent.click(screen.getByTestId("render-edit-wizard-next"));
    expect(screen.getByTestId("render-edit-wizard-back").querySelector("svg")).not.toBeNull();
    expect(screen.queryByTestId("render-edit-delete")).toBeNull();
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
  });

  describe("wizard Save and close", () => {
    function renderWizard(entityId: string | undefined, onSubmit: () => void = () => {}) {
      const write = mock(async () => ({ isSuccess: true, data: { id: "o1" } }));
      renderEdit(
        {
          screen: wizardScreen(),
          initial: { price: 1, reason: "x" },
          ...(entityId !== undefined && { entityId }),
          writeCommand: "order:update",
          onSubmit,
        },
        createMockDispatcher({ write: write as never }),
      );
      return write;
    }

    const saveClose = () => screen.queryByTestId("render-edit-wizard-save-close");

    test("an existing record shows a ghost button that saves and closes through onSubmit", async () => {
      const onSubmit = mock(() => {});
      const write = renderWizard("o1", onSubmit);
      const button = screen.getByTestId("render-edit-wizard-save-close");
      expect(button.className).toContain("text-primary");
      fireEvent.click(button);
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(write).toHaveBeenCalledTimes(1);
    });

    test("creating a new record hides it", () => {
      renderWizard(undefined);
      expect(saveClose()).toBeNull();
    });

    test("the last step hides it because the primary action already saves", () => {
      renderWizard("o1");
      fireEvent.click(screen.getByTestId("render-edit-wizard-next"));
      expect(saveClose()).toBeNull();
    });
  });

  test("drawer form: description, hint and fields stack in one column without a divider", () => {
    render(
      <InsideDrawerProvider value>
        <Form onSubmit={() => {}} testId="drawer-form">
          <Section subtitle="Beschreibung" testId="s">
            <Grid columns={2} flow testId="g">
              <GridCell width="money">
                <span />
              </GridCell>
            </Grid>
          </Section>
        </Form>
      </InsideDrawerProvider>,
    );
    const grid = screen.getByTestId("g");
    expect(grid.className).toContain("flex-col");
    expect(grid.className).not.toContain("flex-wrap");
    expect(grid.firstElementChild?.className).toContain("w-full");
    expect(grid.firstElementChild?.className).not.toContain("sm:w-[200px]");
    expect(screen.getByTestId("drawer-form").querySelector("hr")).toBeNull();
  });

  test("flow grid aligns controls at the bottom and keeps number labels on one line", () => {
    const { grid } = renderFlowGrid("number");
    expect(grid.className).toContain("items-end");
    expect(grid.firstElementChild?.className).toContain("whitespace-nowrap");
  });

  test("number and money cells keep their fixed control width instead of growing with their content", () => {
    const { cells } = renderFlowGrid("number", "money");
    for (const cell of cells) {
      expect(cell.className).not.toContain("min-w-max");
      expect(cell.className).toContain("shrink-0");
    }
    expect(cells[0]?.className).toContain("w-24");
    expect(cells[1]?.className).toContain("w-40");
  });

  test("a money cell in a drawer form is as wide as the other inputs", () => {
    render(
      <DrawerBodyContext.Provider value={true}>
        <GridCell width="money" hideOnNarrow={false}>
          <span data-testid="m" />
        </GridCell>
      </DrawerBodyContext.Provider>,
    );
    const cls = screen.getByTestId("m").parentElement?.className ?? "";
    expect(cls).toContain("w-full");
    expect(cls).not.toContain("w-40");
  });

  test("a select cell takes a full row when it renders as a radio list", () => {
    const { grid } = renderFlowGrid("select");
    expect(grid.firstElementChild?.className).toContain("has-[[data-radio-list]]:w-full");
  });

  test("drawer form renders the summary box above the fields", () => {
    render(
      <InsideDrawerProvider value>
        <Form
          onSubmit={() => {}}
          testId="drawer-form"
          summary={{ title: "Grundmiete · WE-12", subtitle: "Aktuell 850,00 €" }}
        >
          <span />
        </Form>
      </InsideDrawerProvider>,
    );
    expect(screen.getByTestId("drawer-form-summary").textContent).toContain("Grundmiete · WE-12");
  });

  test("screen form renders the summary box too", () => {
    render(
      <Form
        onSubmit={() => {}}
        testId="screen-form"
        screenForm
        fillHeight
        summary={{ title: "Geht direkt an das Team", subtitle: "Antwort per Mail" }}
      >
        <span />
      </Form>,
    );
    const box = screen.getByTestId("screen-form-summary");
    expect(box.textContent).toContain("Geht direkt an das Team");
    expect(box.textContent).toContain("Antwort per Mail");
  });
});

function ActionsHost(): ReactNode {
  const slot = usePageHeaderSlot();
  return <div ref={slot?.setActionsElement} data-testid="actions-host" />;
}
