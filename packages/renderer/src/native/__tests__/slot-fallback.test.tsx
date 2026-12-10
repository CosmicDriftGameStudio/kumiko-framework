import { afterEach, describe, expect, test } from "bun:test";
import type {
  DashboardCustomPanel,
  PlatformComponent,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import {
  ExtensionSectionFallbackContext,
  ExtensionSectionsProvider,
  UnregisteredSlotGap,
} from "../../app/extension-sections.tsx";
import { EditSlotMount } from "../../components/edit-mounts.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { DispatcherProvider, type NavApi, NavProvider } from "../../index.ts";
import { cleanup, createMockDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider, WebOnlySection } = await import("../placeholders.tsx");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");

afterEach(cleanup);

const webOnly: PlatformComponent = { react: { __component: "web-only" }, native: null };
const registered: PlatformComponent = { react: { __component: "Stub" }, native: null };
const withHint: PlatformComponent = {
  react: { __component: "web-only" },
  native: { hint: "app.slot.hint" },
};

function StubSlot(): ReactNode {
  return <span>Stub-Slot</span>;
}

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

function inNative(children: ReactNode, collector: ReturnType<typeof createGapCollector>) {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <NavProvider value={nav}>
        <DispatcherProvider dispatcher={createMockDispatcher({})}>
          <GapCollectorProvider collector={collector}>
            <ExtensionSectionsProvider value={{ Stub: StubSlot }}>
              <ExtensionSectionFallbackContext value={WebOnlySection}>
                {children}
              </ExtensionSectionFallbackContext>
            </ExtensionSectionsProvider>
          </GapCollectorProvider>
        </DispatcherProvider>
      </NavProvider>
    </LocaleProvider>
  );
}

function footerSlot(slot: PlatformComponent): ReactNode {
  return (
    <>
      <EditSlotMount
        slot={slot}
        slotName="footer"
        screenId="incident-edit"
        entityName="incident"
        entityId={null}
        values={{}}
      />
      <UnregisteredSlotGap slot={slot} entityName="incident" />
    </>
  );
}

describe("form footer slot without a native component", () => {
  test("draws nothing and is named in the gap list", () => {
    const gaps = createGapCollector();
    render(inNative(footerSlot(webOnly), gaps));
    expect(screen.queryByText("Stub-Slot")).toBeNull();
    expect(gaps.names()).toEqual(["Extension section"]);
  });

  test("a declared hint shows instead and reports no gap", () => {
    const gaps = createGapCollector();
    render(inNative(footerSlot(withHint), gaps));
    screen.getByText("app.slot.hint");
    expect(gaps.names()).toEqual([]);
  });

  test("a registered component mounts and reports no gap", () => {
    const gaps = createGapCollector();
    render(inNative(footerSlot(registered), gaps));
    screen.getByText("Stub-Slot");
    expect(gaps.names()).toEqual([]);
  });
});

function dashboardWith(component: PlatformComponent): ReactNode {
  const panel: DashboardCustomPanel = { kind: "custom", id: "extra", component };
  return (
    <ScreenHeaderContext
      value={{ setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} }}
    >
      <NativeDashboardBody
        featureName="ops"
        screen={{ id: "ops-overview", type: "dashboard", panels: [panel] }}
        translate={(key) => key}
      />
    </ScreenHeaderContext>
  );
}

describe("dashboard custom panel without a native component", () => {
  test("draws nothing and is named in the gap list", () => {
    const gaps = createGapCollector();
    render(inNative(dashboardWith(webOnly), gaps));
    expect(screen.queryByText("Stub-Slot")).toBeNull();
    expect(gaps.names()).toContain("dashboard-custom");
  });

  test("a declared hint shows instead", () => {
    const gaps = createGapCollector();
    render(inNative(dashboardWith(withHint), gaps));
    screen.getByText("app.slot.hint");
    expect(gaps.names()).not.toContain("dashboard-custom");
  });

  test("a registered component mounts", () => {
    const gaps = createGapCollector();
    render(inNative(dashboardWith(registered), gaps));
    screen.getByText("Stub-Slot");
  });
});
