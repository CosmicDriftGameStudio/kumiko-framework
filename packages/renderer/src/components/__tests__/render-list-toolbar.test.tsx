// The create button and the toolbar actions of a list: where they stand, how they look, and the
// noun the list counts. How the page header and the table draw them is tested in web/ and native/.

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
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
import { RenderList, type RenderListProps, type ToolbarActionButton } from "../render-list.tsx";
import { composeEmptyState } from "../render-list-toolbar.tsx";
import {
  resolveItemNoun,
  splitToolbarActions,
  withPlusIconFallback,
} from "../render-list-toolbar-model.ts";

const Button = ({ children, testId, ariaLabel, title, size, icon, variant }: ButtonProps) => (
  <button
    type="button"
    title={title}
    aria-label={ariaLabel}
    data-testid={testId}
    data-size={size ?? "md"}
    data-icon={icon}
    data-variant={variant}
  >
    {children}
  </button>
);

const PageHeader = ({ actions, overflowItems }: PageHeaderProps) => (
  <header>
    {actions}
    {overflowItems?.map((item) => (
      <span key={item.id} data-testid={item.testId}>
        {item.label}
      </span>
    ))}
  </header>
);

const DataTable = ({ toolbarEnd }: DataTableProps): ReactNode => (
  <div role="toolbar">{toolbarEnd}</div>
);

const primitives = createStubPrimitives({ Button, PageHeader, DataTable });

const listScreen: EntityListScreenDefinition = {
  id: "widget-list",
  type: "entityList",
  entity: "widget",
  columns: ["name"],
};

const widget: EntityDefinition = {
  name: "widget",
  fields: { name: { type: "text", allowPlaintext: "test fixture value, not personal data" } },
};

type ListOptions = Partial<RenderListProps> & {
  readonly placement?: Partial<EntityListScreenDefinition>;
  /** Below md the page header is compact and keeps every action. */
  readonly compact?: boolean;
  readonly pageHeader?: boolean;
};

function mountList(options: ListOptions) {
  const { placement, compact = false, pageHeader = true, ...props } = options;
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={primitives}>
        <PageHeaderSlotAvailableProvider value={pageHeader}>
          <PageHeaderCompactProvider value={compact}>
            <RenderList
              screen={{ ...listScreen, ...placement }}
              entity={widget}
              rows={[]}
              featureName="shop"
              {...props}
            />
          </PageHeaderCompactProvider>
        </PageHeaderSlotAvailableProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
}

const onCreate = () => {};
const action = (id: string, label: string, extra: Partial<ToolbarActionButton> = {}) =>
  ({ id, label, onTrigger: () => {}, ...extra }) satisfies ToolbarActionButton;
const capture = action("capture", "Capture", { style: "primary" });
const upload = action("upload", "Upload", { style: "primary" });

const CREATE = "render-list-create";
const CAPTURE = "render-list-toolbar-action-capture";
const UPLOAD = "render-list-toolbar-action-upload";
const idsIn = (role: "banner" | "toolbar") =>
  Array.from(screen.queryByRole(role)?.querySelectorAll("[data-testid]") ?? []).map((element) =>
    element.getAttribute("data-testid"),
  );

describe("where the create button and the actions stand", () => {
  const inToolbar = { createPlacement: "toolbar" } as const;
  const allInToolbar = { ...inToolbar, toolbarActionsPlacement: "toolbar" } as const;
  const actionInToolbar = { toolbarActionsPlacement: "toolbar" } as const;

  test.each<[string, ListOptions, header: string[], toolbar: string[]]>([
    ["create by default", {}, [CREATE], []],
    ["create in the toolbar", { placement: inToolbar }, [], [CREATE]],
    ["create below md", { placement: inToolbar, compact: true }, [CREATE], []],
    ["primary actions", { toolbarActions: [capture, upload] }, [CAPTURE, UPLOAD, CREATE], []],
    [
      "an action in the toolbar, after create",
      { placement: allInToolbar, toolbarActions: [capture] },
      [],
      [CREATE, CAPTURE],
    ],
    [
      "an action in the toolbar below md",
      { placement: actionInToolbar, toolbarActions: [capture], compact: true },
      [CREATE, CAPTURE],
      [],
    ],
  ])("%s", (_name, options, header, toolbar) => {
    mountList({ onCreate, ...options });
    expect(idsIn("banner")).toEqual(header);
    expect(idsIn("toolbar")).toEqual(toolbar);
    expect(screen.queryAllByRole("banner")).toHaveLength(header.length === 0 ? 0 : 1);
  });

  const load = action("load", "Load", { style: "secondary" });
  const drop = action("drop", "Drop", { style: "secondary", confirm: "Sure?" });

  test.each([
    ["by default non-primary actions stay in the toolbar", undefined, [], [load, drop]],
    ["an explicit header takes all but one with confirm", "header", [load], [drop]],
  ] as const)("%s", (_name, toolbarActionsPlacement, promoted, inToolbar) => {
    const split = splitToolbarActions({
      toolbarActions: [load, drop],
      toolbarActionsPlacement,
      pageHeaderSlotAvailable: true,
      pageHeaderCompact: false,
      createInPageHeader: false,
    });
    expect(split.promotedToolbarActions).toEqual([...promoted]);
    expect(split.toolbarActionsInToolbar).toEqual([...inToolbar]);
  });
});

describe("how the buttons look", () => {
  const custom = { createIcon: "calendar", createVariant: "secondary" } as const;

  test.each([
    [false, {}, "plus", "primary"],
    [true, {}, "plus", "primary"],
    [false, custom, "calendar", "secondary"],
    [true, custom, "calendar", "secondary"],
  ] as const)("compact %p, %p: icon %s, variant %s", (compact, placement, icon, variant) => {
    mountList({ onCreate, compact, placement });
    const create = screen.getByTestId(CREATE);
    expect(create.getAttribute("data-icon")).toBe(icon);
    expect(create.getAttribute("data-variant")).toBe(variant);
  });

  test.each(["calendar", "plus"] as const)(
    "the create button of an empty list: %s",
    (createIcon) => {
      const box = composeEmptyState({
        Text: primitives.Text,
        Button,
        emptyState: undefined,
        onCreate,
        emptyContent: undefined,
        narrowed: false,
        namedFilterEmpty: undefined,
        defaultFilterActive: false,
        onShowAll: undefined,
        translate: (key) => key,
        createInPageHeader: false,
        effectiveCreateLabel: "New",
        createIcon,
      });
      render(<PrimitivesProvider value={primitives}>{box}</PrimitivesProvider>);
      const create = screen.getByTestId("render-list-empty-create");
      expect(create.getAttribute("data-icon")).toBe(createIcon);
    },
  );

  test("a promoted action is as large as the create button", () => {
    const { unmount } = mountList({ onCreate });
    const createSize = screen.getByTestId(CREATE).getAttribute("data-size");
    unmount();
    mountList({ toolbarActions: [capture] });
    expect(screen.getByTestId(CAPTURE).getAttribute("data-size")).toBe(createSize);
  });

  test("plus icon fallback: only for a sole icon-less primary action", () => {
    const withIcon = action("iconic", "Iconic", { style: "primary", icon: "check" });
    expect(withPlusIconFallback(capture, [capture]).icon).toBe("plus");
    expect(withPlusIconFallback(capture, [capture, withIcon]).icon).toBe("plus");
    expect(withPlusIconFallback(capture, [capture, upload]).icon).toBeUndefined();
    expect(withPlusIconFallback(withIcon, [withIcon]).icon).toBe("check");
  });
});

describe("more than two icon actions collapse to icons", () => {
  const icon = "archive";
  const sync = action("sync", "Sync", { icon });
  const exportAll = action("export", "Export", { icon });
  const archive = action("archive", "Archive", { icon });

  test("the label moves to the accessible name and leaves the button", () => {
    mountList({ pageHeader: false, toolbarActions: [sync, exportAll, archive] });
    for (const { id, label } of [sync, exportAll, archive]) {
      const button = screen.getByTestId(`render-list-toolbar-action-${id}`);
      expect(button.getAttribute("data-size")).toBe("icon");
      expect(button.getAttribute("aria-label")).toBe(label);
      expect(button.getAttribute("title")).toBe(label);
      expect(button.textContent).toBe("");
      // Without the icon the collapsed button would be empty and unlabelled.
      expect(button.getAttribute("data-icon")).toBe(icon);
    }
  });

  test.each([
    ["two actions", [sync, exportAll]],
    ["one of three without an icon", [sync, exportAll, action("archive", "Archive")]],
  ])("%s keep their labels", (_name, toolbarActions) => {
    mountList({ pageHeader: false, toolbarActions });
    const button = screen.getByTestId("render-list-toolbar-action-sync");
    expect(button.getAttribute("data-size")).toBe("md");
    expect(button.textContent).toBe("Sync");
  });
});

test.each([
  ["the screen's itemNounKey", undefined, "orders"],
  ["the itemNounKey input before the screen's", "shop:noun:prop", "contracts"],
])("the counted noun comes from %s", (_name, itemNounKey, expected) => {
  const nouns = new Map([
    ["shop:noun:order", "orders"],
    ["shop:noun:prop", "contracts"],
  ]);
  const noun = resolveItemNoun({
    screen: { ...listScreen, entity: "__projection__", itemNounKey: "shop:noun:order" },
    itemNounKey,
    translate: (key) => nouns.get(key) ?? key,
    createLabel: undefined,
    searchPlaceholder: undefined,
    featureName: "shop",
  });
  expect(noun?.(2)).toBe(expected);
});
