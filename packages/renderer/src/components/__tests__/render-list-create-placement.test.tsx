import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { render, screen as rtlScreen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  PageHeaderCompactProvider,
  PageHeaderSlotAvailableProvider,
} from "../../page-header-slot.ts";
import {
  type ButtonProps,
  type DataTableProps,
  type PageHeaderProps,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { RenderList } from "../render-list.tsx";
import { composeEmptyState } from "../render-list-toolbar.tsx";
import { withPlusIconFallback } from "../render-list-toolbar-model.ts";

const TestButton: ComponentType<ButtonProps> = ({
  children,
  onClick,
  testId,
  size,
  icon,
  variant,
}) => (
  <button
    type="button"
    data-testid={testId}
    data-icon={icon}
    data-variant={variant}
    data-size={size ?? "md"}
    onClick={() => {
      void onClick?.();
    }}
  >
    {children}
  </button>
);

const TestPageHeader: ComponentType<PageHeaderProps> = ({ actions, overflowItems }) => (
  <header>
    {actions}
    {overflowItems?.map((item) => (
      <span key={item.id} data-testid={item.testId}>
        {item.label}
      </span>
    ))}
  </header>
);
const toolbarOnlyDataTable: ComponentType<DataTableProps> = ({ toolbarEnd }) => (
  <div data-testid="toolbar-end">{toolbarEnd}</div>
);
const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const testPrimitives = createStubPrimitives({
  Button: TestButton,
  PageHeader: TestPageHeader,
  Banner: passChildren,
  Field: passChildren,
  Input: noop,
  DataTable: toolbarOnlyDataTable,
  Form: passChildren,
  Section: passChildren,
  Card: passChildren,
  Grid: passChildren,
  GridCell: passChildren,
  Text: passChildren,
  Heading: noop,
  Dialog: noop,
  Modal: noop,
  Lightbox: noop,
  ConfigSourceBadge: noop,
  ConfigCascadeView: noop,
  Link: noop,
});

const entity: EntityDefinition = {
  name: "entity",
  fields: {
    name: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      maxLength: 50,
      required: false,
      searchable: false,
      sortable: false,
    },
  },
};

const listScreen: EntityListScreenDefinition = {
  id: "widget-list",
  type: "entityList",
  entity: "widget",
  columns: ["name"],
};

const newContractAction = {
  id: "new-contract",
  label: "New contract",
  style: "primary",
  onTrigger: () => {},
} as const;

function renderList(
  compact: boolean,
  createPlacement: "header" | "toolbar",
  placement: Pick<EntityListScreenDefinition, "toolbarActionsPlacement" | "createVariant"> = {},
  withAction = false,
  createIcon?: EntityListScreenDefinition["createIcon"],
): void {
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={testPrimitives}>
        <PageHeaderSlotAvailableProvider value={true}>
          <PageHeaderCompactProvider value={compact}>
            <RenderList
              screen={{
                ...listScreen,
                createPlacement,
                ...placement,
                ...(createIcon !== undefined && { createIcon }),
              }}
              entity={entity}
              rows={[]}
              featureName="header-fixture"
              onCreate={() => {}}
              {...(withAction && { toolbarActions: [newContractAction] })}
            />
          </PageHeaderCompactProvider>
        </PageHeaderSlotAvailableProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
}

describe("RenderList createPlacement", () => {
  test("toolbar: one create button in the toolbar and none in the header when not compact", () => {
    renderList(false, "toolbar");
    expect(
      within(rtlScreen.getByTestId("toolbar-end")).getAllByTestId("render-list-create"),
    ).toHaveLength(1);
    expect(rtlScreen.queryByRole("banner")).toBeNull();
  });

  test("toolbar: a compact header keeps the only create button", () => {
    renderList(true, "toolbar");
    expect(rtlScreen.getAllByTestId("render-list-create")).toHaveLength(1);
    within(rtlScreen.getByRole("banner")).getByTestId("render-list-create");
  });

  test("header (default): the create button stays in the header", () => {
    renderList(false, "header");
    within(rtlScreen.getByRole("banner")).getByTestId("render-list-create");
    expect(
      within(rtlScreen.getByTestId("toolbar-end")).queryByTestId("render-list-create"),
    ).toBeNull();
  });
});

describe("RenderList createIcon", () => {
  test.each([
    { compact: false, label: "normal button" },
    { compact: true, label: "compact icon-only button" },
  ])("$label: createIcon replaces the default plus", ({ compact }) => {
    renderList(compact, "header", {}, false, "calendar");
    expect(rtlScreen.getByTestId("render-list-create").getAttribute("data-icon")).toBe("calendar");
  });

  test.each([false, true])("compact=%p: without createIcon the button keeps plus", (compact) => {
    renderList(compact, "header");
    expect(rtlScreen.getByTestId("render-list-create").getAttribute("data-icon")).toBe("plus");
  });

  test.each([
    { createIcon: "calendar" as const, expected: "calendar" },
    { createIcon: "plus" as const, expected: "plus" },
  ])("the empty-state create button shows $expected", ({ createIcon, expected }) => {
    render(
      <PrimitivesProvider value={testPrimitives}>
        {composeEmptyState({
          Text: testPrimitives.Text,
          Button: TestButton,
          emptyState: undefined,
          onCreate: () => {},
          emptyContent: undefined,
          narrowed: false,
          namedFilterEmpty: undefined,
          defaultFilterActive: false,
          onShowAll: undefined,
          translate: (key) => key,
          createInPageHeader: false,
          effectiveCreateLabel: "New",
          createIcon,
        })}
      </PrimitivesProvider>,
    );
    expect(rtlScreen.getByTestId("render-list-empty-create").getAttribute("data-icon")).toBe(
      expected,
    );
  });
});

describe("RenderList createVariant", () => {
  test.each([false, true])(
    "compact=%p: the header create button is primary by default",
    (compact) => {
      renderList(compact, "header");
      expect(rtlScreen.getByTestId("render-list-create").getAttribute("data-variant")).toBe(
        "primary",
      );
    },
  );

  test.each([false, true])(
    "compact=%p: createVariant secondary renders a secondary button",
    (compact) => {
      renderList(compact, "header", { createVariant: "secondary" });
      expect(rtlScreen.getByTestId("render-list-create").getAttribute("data-variant")).toBe(
        "secondary",
      );
    },
  );
});

describe("RenderList toolbarActionsPlacement", () => {
  test("toolbar: from md the action is in the toolbar after the create button, not in the header", () => {
    renderList(false, "toolbar", { toolbarActionsPlacement: "toolbar" }, true);
    const toolbarEnd = rtlScreen.getByTestId("toolbar-end");
    const create = within(toolbarEnd).getByTestId("render-list-create");
    const action = within(toolbarEnd).getByTestId("render-list-toolbar-action-new-contract");
    expect(create.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rtlScreen.queryByRole("banner")).toBeNull();
  });

  test("toolbar: below md the action stays in the header", () => {
    renderList(true, "header", { toolbarActionsPlacement: "toolbar" }, true);
    within(rtlScreen.getByRole("banner")).getByTestId("render-list-toolbar-action-new-contract");
    expect(
      within(rtlScreen.getByTestId("toolbar-end")).queryByTestId(
        "render-list-toolbar-action-new-contract",
      ),
    ).toBeNull();
  });

  test("plus icon fallback: only for a sole icon-less primary action", () => {
    const second = { ...newContractAction, id: "other" };
    const withIcon = { ...newContractAction, id: "iconic", icon: "check" } as const;
    expect(withPlusIconFallback(newContractAction, [newContractAction]).icon).toBe("plus");
    expect(withPlusIconFallback(newContractAction, [newContractAction, withIcon]).icon).toBe(
      "plus",
    );
    expect(
      withPlusIconFallback(newContractAction, [newContractAction, second]).icon,
    ).toBeUndefined();
    expect(withPlusIconFallback(withIcon, [withIcon]).icon).toBe("check");
  });

  test("header (default): a primary action stands in the header", () => {
    renderList(false, "header", {}, true);
    within(rtlScreen.getByRole("banner")).getByTestId("render-list-toolbar-action-new-contract");
  });
});
