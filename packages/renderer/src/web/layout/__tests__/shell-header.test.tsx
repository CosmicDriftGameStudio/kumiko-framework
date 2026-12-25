import { describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import type { AppSchema, FeatureSchema } from "../../../index.ts";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  NavProvider,
  PageHeaderCompactProvider,
} from "../../../index.ts";
import { createStubNav } from "../../../testing.ts";
import {
  atViewportWidth,
  fireEvent,
  render,
  renderWithSidebar,
  screen,
} from "../../__tests__/test-utils.tsx";
import { DefaultPageHeader } from "../../primitives/page-header.tsx";
import { PageHeaderSlotProvider } from "../page-header-slot.tsx";
import { ShellHeader } from "../shell-header.tsx";
import { SHELL_HEADER_CONTROLS_CLASSES } from "../uniform-bar-controls.ts";

const emptySchema: AppSchema = { features: [] };

const routedSchema = {
  featureName: "showcase",
  entities: {},
  screens: [{ id: "orders", type: "entityList", entity: "x", columns: [] }],
  navs: [{ id: "orders", label: "Orders", screen: "orders", order: 10 }],
} as FeatureSchema;

const routedNav = createStubNav({ route: { screenId: "orders" } });

const itemsNav = { id: "item-list", label: "Items", screen: "item-list", order: 10 };
const itemSchema = {
  featureName: "showcase",
  entities: {},
  screens: [
    { id: "item-list", type: "entityList", entity: "item", columns: [] },
    { id: "item-edit", type: "entityEdit", entity: "item", listScreenId: "item-list" },
  ],
  navs: [itemsNav],
} as unknown as FeatureSchema;
const itemRecordRoute = { screenId: "item-edit", entityId: "item-1" };

const renderRouted = (children: ReactNode, nav: ReturnType<typeof createStubNav> = routedNav) =>
  renderWithSidebar(<NavProvider value={nav}>{children}</NavProvider>);
const renderWithSlots = (children: ReactNode, nav = routedNav) =>
  renderRouted(<PageHeaderSlotProvider>{children}</PageHeaderSlotProvider>, nav);

const breadcrumbItems = () =>
  Array.from(document.querySelectorAll("[data-slot='breadcrumb-item']"));
const pageHeaderSlot = (name: "actions" | "status" | "inline") =>
  document.querySelector(`[data-kumiko-layout='page-header-${name}']`);
const h1 = () => screen.getByRole("heading", { level: 1 });
const testButton = (label: string, testId: string) => (
  <button type="button" data-testid={testId}>
    {label}
  </button>
);

describe("ShellHeader", () => {
  test("is 56px (h-14) and does not shrink with the icon rail", () => {
    renderWithSidebar(<ShellHeader schema={emptySchema} />);
    const header = screen.getByRole("banner");
    expect(header.className).toContain("h-14");
    expect(header.className).not.toContain("sidebar-wrapper:h-12");
  });

  test('carries the data-kumiko-layout="shell-header" marker that drives --shell-header-height', () => {
    renderWithSidebar(<ShellHeader schema={emptySchema} />);
    const header = screen.getByRole("banner");
    expect(header.getAttribute("data-kumiko-layout")).toBe("shell-header");
  });

  test("the last crumb is the page h1", () => {
    renderRouted(<ShellHeader schema={routedSchema} />);
    expect(h1().textContent).toBe("Orders");
  });

  describe("edit screen that is also a nav entry", () => {
    const editSchema = {
      ...itemSchema,
      navs: [itemsNav, { id: "item-new", label: "New item", screen: "item-edit", order: 20 }],
    } as unknown as FeatureSchema;

    function crumbLabels(entityId: string | undefined): string[] {
      renderRouted(<ShellHeader schema={editSchema} />, {
        ...routedNav,
        route: { screenId: "item-edit", ...(entityId !== undefined && { entityId }) },
      });
      return breadcrumbItems().map((item) => item.textContent ?? "");
    }

    test("create route keeps the nav label as the only crumb", () => {
      expect(crumbLabels(undefined)).toEqual(["New item"]);
    });

    test("existing record shows the parent list before the title", () => {
      const labels = crumbLabels("item-1");
      expect(labels).toHaveLength(2);
      expect(labels[0]).toContain("item-list");
    });
  });

  describe("edit screen reached from its list only", () => {
    const pageSchema = {
      featureName: "pages",
      entities: {},
      screens: [
        { id: "page-list", type: "entityList", entity: "page", columns: [] },
        { id: "page-edit", type: "entityEdit", entity: "page", listScreenId: "page-list" },
      ],
      navs: [{ id: "page-list", label: "Pages", screen: "page-list", order: 10 }],
    } as unknown as FeatureSchema;
    const pageTranslations = {
      en: {
        "screen:page-list.title": "Pages",
        "screen:page-edit.title": "Edit page",
        "screen:page-edit.createTitle": "New page",
      },
    };

    function headingFor(entityId: string | undefined): string | null {
      renderWithSidebar(
        <LocaleProvider
          resolver={createStaticLocaleResolver({ locale: "en" })}
          fallbackBundles={[pageTranslations]}
        >
          <NavProvider
            value={{
              ...routedNav,
              route: { screenId: "page-edit", ...(entityId !== undefined && { entityId }) },
            }}
          >
            <ShellHeader schema={pageSchema} />
          </NavProvider>
        </LocaleProvider>,
      );
      return h1().textContent;
    }

    test("opened without a record it reads as the create title", () => {
      expect(headingFor(undefined)).toBe("New page");
    });

    test("an existing record keeps the edit title", () => {
      expect(headingFor("page-1")).toBe("Edit page");
    });
  });

  describe("two navs on the same screen", () => {
    const twoNavSchema: AppSchema = {
      features: [
        {
          featureName: "adminshell",
          entities: {},
          screens: [{ id: "my-caps", type: "entityList", entity: "x", columns: [] }],
          navs: [{ id: "my-caps", label: "Plans and limits", screen: "my-caps", order: 10 }],
        } as FeatureSchema,
        {
          featureName: "platform",
          entities: {},
          screens: [],
          navs: [{ id: "quota", label: "Quota", screen: "adminshell:screen:my-caps", order: 20 }],
        } as FeatureSchema,
      ],
    };

    function crumbLabel(allowedNavQns: ReadonlySet<string> | undefined): string | null {
      renderRouted(
        <ShellHeader
          schema={twoNavSchema}
          {...(allowedNavQns !== undefined && { allowedNavQns })}
        />,
        { ...routedNav, route: { screenId: "my-caps" } },
      );
      return h1().textContent;
    }

    test("the title follows the nav the sidebar shows", () => {
      expect(crumbLabel(new Set(["platform:nav:quota"]))).toBe("Quota");
    });

    test("without allowedNavQns the first nav on the screen wins", () => {
      expect(crumbLabel(undefined)).toBe("Plans and limits");
    });

    test("falls back to the unfiltered tree when the allowed navs do not cover the screen", () => {
      expect(crumbLabel(new Set())).toBe("Plans and limits");
    });
  });

  describe("bodyTitle: the screen's title block is the h1", () => {
    function renderBodyTitle(
      withRecordTitle: boolean,
      navigate: (to: unknown) => void,
      navInBar = false,
    ): void {
      renderWithSlots(
        <>
          <ShellHeader schema={itemSchema} navInBar={navInBar} />
          <DefaultPageHeader
            title="Edit vehicle"
            bodyTitle
            {...(withRecordTitle && { recordTitle: "VW Golf" })}
          />
        </>,
        { ...routedNav, navigate, route: itemRecordRoute },
      );
    }

    test("on a phone the bar shows the parent list as a working link and no h1", () => {
      const navigate = mock((_to: unknown) => {});
      atViewportWidth(500, () => {
        renderBodyTitle(false, navigate);
        expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
        fireEvent.click(screen.getByRole("link", { name: /item-list/ }));
      });
      expect(navigate).toHaveBeenCalledWith({ screenId: "item-list" });
    });

    test("on a phone the record's short title wins over the parent link", () => {
      atViewportWidth(500, () => {
        renderBodyTitle(true, () => {});
        const items = breadcrumbItems();
        expect(items).toHaveLength(1);
        expect(items[0]?.textContent).toBe("VW Golf");
        expect(screen.queryByRole("link", { name: /item-list/ })).toBeNull();
      });
    });

    test("with a bottom bar an arrow before the record title leads to the list", () => {
      const navigate = mock((_to: unknown) => {});
      atViewportWidth(500, () => {
        renderBodyTitle(true, navigate, true);
        fireEvent.click(screen.getByRole("link", { name: /item-list/ }));
        expect(breadcrumbItems()[0]?.textContent).toBe("VW Golf");
      });
      expect(navigate).toHaveBeenCalledWith({ screenId: "item-list" });
    });

    test("on desktop the bar shows only the way back, the body owns the title", () => {
      const navigate = mock((_to: unknown) => {});
      renderBodyTitle(true, navigate);
      expect(breadcrumbItems()).toHaveLength(1);
      expect(screen.queryByText("VW Golf")).toBeNull();
      expect(document.querySelector("[data-slot='breadcrumb-separator']")).not.toBeNull();
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
      fireEvent.click(screen.getByRole("link", { name: /item-list/ }));
      expect(navigate).toHaveBeenCalledWith({ screenId: "item-list" });
    });
  });

  test("recordTitle from the PageHeader becomes the middle crumb between list and h1", () => {
    renderWithSlots(
      <>
        <ShellHeader schema={itemSchema} />
        <DefaultPageHeader title="Edit vehicle" recordTitle="VW Golf" />
      </>,
      { ...routedNav, route: itemRecordRoute },
    );
    const items = breadcrumbItems();
    expect(items).toHaveLength(3);
    expect(items[1]?.textContent).toBe("VW Golf");
    expect(h1().textContent).toBe("Edit vehicle");
    expect(items[2]?.contains(h1())).toBe(true);
    for (const parent of items.slice(0, 2)) {
      expect(parent.className).toContain("hidden");
      expect(parent.className).toContain("@xs:inline-flex");
    }
    expect(items[2]?.className).not.toContain("hidden");
  });

  test("buttons portalled into the header actions slot get the height of the shell header controls", () => {
    renderWithSlots(
      <>
        <ShellHeader schema={routedSchema} />
        <DefaultPageHeader actions={<button type="button">AI</button>} />
      </>,
    );
    const actions = pageHeaderSlot("actions");
    expect(actions?.className).toContain(SHELL_HEADER_CONTROLS_CLASSES);
    expect(actions?.textContent).toBe("AI");
  });

  test("below sm the actions container is capped at half the header so the h1 keeps its width", () => {
    renderWithSlots(<ShellHeader schema={routedSchema} />);
    const actions = pageHeaderSlot("actions");
    const container = actions?.parentElement;
    expect(container?.className).toContain("max-w-[50%]");
    expect(container?.className).toContain("sm:max-w-none");
    expect(container?.className).toContain("min-w-0");
    expect(actions?.className).toContain("min-w-0");
  });

  test("phone: wide actions shrink inside a capped container, the h1 keeps truncating and the overflow trigger never shrinks", () => {
    // Compact set directly: the shared CI happy-dom does not reliably report
    // a resized viewport through matchMedia.
    renderWithSlots(
      <>
        <PageHeaderCompactProvider value={true}>
          <ShellHeader schema={routedSchema} headerActions={<span>app actions</span>} />
        </PageHeaderCompactProvider>
        <DefaultPageHeader
          title="Order 17"
          actions={testButton(
            "A very long primary action label that would push the title out",
            "wide-action",
          )}
        />
      </>,
    );
    const heading = h1();
    expect(heading.className).toContain("truncate");
    const actions = pageHeaderSlot("actions");
    expect(actions?.contains(screen.getByTestId("wide-action"))).toBe(true);
    expect(actions?.className).toContain("min-w-0");
    expect(actions?.className.split(" ")).toContain("overflow-hidden");
    expect(actions?.className).toContain("[&_button]:whitespace-nowrap");
    const container = actions?.parentElement;
    expect(container?.className).toContain("max-w-[60%]");
    expect(container?.className).toContain("min-w-0");
    expect(screen.getByTestId("shell-header-overflow-trigger").className).toContain("shrink-0");
  });

  test("PageHeader portals status and actions into the header slots", () => {
    renderWithSlots(
      <>
        <ShellHeader schema={routedSchema} />
        <DefaultPageHeader
          title="Order 17"
          status={<span data-testid="st">open</span>}
          actions={testButton("Edit", "act")}
        />
      </>,
    );
    const status = pageHeaderSlot("status");
    const actions = pageHeaderSlot("actions");
    expect(status?.contains(screen.getByTestId("st"))).toBe(true);
    expect(actions?.contains(screen.getByTestId("act"))).toBe(true);
    expect(h1().textContent).toBe("Order 17");
  });

  test("without a shell the PageHeader keeps the inline placement", () => {
    render(
      <DefaultPageHeader
        status={<span data-testid="st">open</span>}
        actions={testButton("Edit", "act")}
      />,
    );
    const inline = pageHeaderSlot("inline");
    expect(inline?.contains(screen.getByTestId("st"))).toBe(true);
    expect(inline?.contains(screen.getByTestId("act"))).toBe(true);
  });
});
