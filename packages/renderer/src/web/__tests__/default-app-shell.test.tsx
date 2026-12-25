import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { FeatureSchema } from "../../index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../index.ts";
import { DefaultAppShell } from "../layout/default-app-shell.tsx";
import {
  createMockDispatcher,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
} from "./test-utils.tsx";

const forAdmins = { access: { roles: ["SystemAdmin"] } };
const listOf = (id: string) => ({
  id,
  type: "entityList" as const,
  entity: "x",
  columns: [],
});
const showcase: FeatureSchema = {
  featureName: "showcase",
  entities: {},
  screens: [listOf("public-screen"), { ...listOf("sysadmin-screen"), ...forAdmins }],
  navs: [
    { id: "public", label: "Public", screen: "public-screen", order: 10 },
    { id: "sysadmin", label: "Sysadmin", screen: "sysadmin-screen", order: 20, ...forAdmins },
  ],
};
const sysadmin = { id: "u1", roles: ["SystemAdmin", "User"] };

const shell = (
  props: Partial<Parameters<typeof DefaultAppShell>[0]> = {},
  content: ReactNode = "content",
) => (
  <DefaultAppShell brand="Brand" schema={showcase} {...props}>
    {content}
  </DefaultAppShell>
);

const region = (name: string) => document.querySelector(`[data-kumiko-layout='${name}']`);
const slotClasses = (name: string) => [
  ...(document.querySelector(`[data-slot='${name}']`)?.classList ?? []),
];

describe("DefaultAppShell", () => {
  // Without the user the shell once hid every role-gated entry from sysadmins too.
  test.each([
    ["without a user role-gated nav and screens are closed", undefined, false],
    ["a user with the role sees both", sysadmin, true],
  ])("%s", (_name, user, allowed) => {
    render(
      <DispatcherProvider dispatcher={createMockDispatcher()}>
        {shell(
          user && { user },
          <KumikoScreen schema={showcase} qn="showcase:screen:sysadmin-screen" />,
        )}
      </DispatcherProvider>,
    );
    expect(screen.queryByText("Public")).not.toBeNull();
    expect(screen.queryByText("Sysadmin") !== null).toBe(allowed);
    expect(screen.queryByTestId("kumiko-screen-access-denied") === null).toBe(allowed);
  });

  test("headerActions stand at the right end of the top bar", () => {
    render(shell({ headerActions: <button type="button">Theme</button> }));
    expect(region("header-actions")?.parentElement?.className).toContain("ml-auto");
    expect(region("header-actions")?.textContent).toBe("Theme");
  });

  test("without headerActions there is no empty slot", () => {
    render(shell());
    expect(region("header-actions")).toBeNull();
  });

  test("exactly one main holds the content, the header is outside it", () => {
    render(shell({}, <div data-testid="screen-content">content</div>));
    const main = screen.getByRole("main");
    expect(main.contains(screen.getByTestId("screen-content"))).toBe(true);
    expect(main.contains(screen.getByRole("banner"))).toBe(false);
  });

  test("by default the shell fills the viewport and main scrolls, on the card colour", () => {
    render(shell());
    expect(slotClasses("sidebar-wrapper")).toContain("h-svh");
    expect(slotClasses("sidebar-inset")).toEqual(expect.arrayContaining(["min-h-0", "bg-card"]));
    const main = [...screen.getByRole("main").classList];
    expect(main).toEqual(expect.arrayContaining(["min-h-0", "flex-1", "overflow-auto"]));
  });

  test("fill={false} goes back to page scroll", () => {
    render(shell({ fill: false }));
    expect(slotClasses("sidebar-wrapper")).not.toContain("h-svh");
    expect(slotClasses("sidebar-inset")).not.toContain("min-h-0");
  });

  test("a control row wider than the sidebar wraps instead of covering the content", () => {
    render(shell({ sidebarActions: <button type="button">Wide control</button> }));
    expect(region("sidebar-actions")?.classList.contains("flex-wrap")).toBe(true);
  });

  describe("on a phone", () => {
    restoreViewportWidthAfterEach();

    const appWith = (count: number): FeatureSchema => {
      const ids = Array.from({ length: count }, (_, index) => `page-${index}`);
      return {
        featureName: "showcase",
        entities: {},
        screens: ids.map(listOf),
        navs: ids.map((id, order) => ({ id, label: id, screen: id, icon: "table", order })),
      };
    };

    test.each([
      [5, true],
      [6, false],
    ])("%p entries stand in a bar at the bottom: %p", (count, inBar) => {
      setViewportWidth(390);
      render(shell({ schema: appWith(count) }));
      expect(region("mobile-nav-bar") !== null).toBe(inBar);
      expect(document.querySelector("[data-sidebar='trigger']") === null).toBe(inBar);
      expect(screen.queryByRole("link", { name: "page-0" }) !== null).toBe(inBar);
    });

    test("the settings entry counts as one of the five", () => {
      setViewportWidth(390);
      render(shell({ schema: appWith(5), settingsScreenId: "page-0" }));
      expect(region("mobile-nav-bar")).toBeNull();
    });
  });

  test("a qualified settings screen id links like a short one", () => {
    setViewportWidth(1280);
    render(shell({ settingsScreenId: "showcase:screen:public-screen" }));
    const link = document.querySelector("[data-kumiko-layout='sidebar-settings'] a");
    expect(link?.getAttribute("href")).not.toContain(":screen:");
    expect(link?.getAttribute("href")).toContain("public-screen");
  });

  test("sidebar trigger and rail are named from the translations, not the vendored English", () => {
    const toggle = "Seitenleiste ein- oder ausblenden";
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "de" })}
        fallbackBundles={[{ de: { "kumiko.sidebar.toggle": toggle } }, kumikoDefaultTranslations]}
      >
        {shell()}
      </LocaleProvider>,
    );
    expect(document.querySelector("[data-sidebar='trigger']")?.textContent).toBe(toggle);
    const rail = document.querySelector("[data-sidebar='rail']");
    expect(rail?.getAttribute("aria-label")).toBe(toggle);
    expect(rail?.getAttribute("title")).toBe(toggle);
    expect(document.body.textContent).not.toContain("Toggle Sidebar");
  });
});
