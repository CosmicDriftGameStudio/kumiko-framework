import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { fireEvent, screen, waitFor, within } from "../../web/__tests__/test-utils.tsx";
import type { NativeFileServer } from "../file-server.ts";
import type { NativeSystemControls } from "../system-controls.ts";
import {
  NARROW,
  onRoutedStack,
  openShell,
  opsFeature,
  type ShellOptions,
  StandInSplit,
  WIDE,
} from "./_shell-stage.tsx";
import { onPlatform, setWindowSize } from "./native-test-utils.tsx";

const { Alert } = await import("react-native");
const { useSystemControls } = await import("../system-controls.ts");
const { useNativeFileServer } = await import("../file-server.ts");

onRoutedStack();

const overview: DashboardScreenDefinition = {
  id: "overview",
  type: "dashboard",
  panels: [
    {
      kind: "stat-group",
      id: "kpis",
      stats: [
        {
          kind: "stat",
          id: "failed",
          label: "Failed jobs",
          query: "ops:query:failed",
          valueField: "count",
          tone: "negative",
        },
      ],
    },
  ],
};
const feature: FeatureSchema = {
  ...opsFeature,
  screens: [
    overview,
    ...opsFeature.screens,
    { id: "probe", type: "custom", renderer: { react: "probe" } },
  ],
  navs: [
    ...(opsFeature.navs ?? []),
    { id: "overview", label: "Overview", screen: "overview", home: true, order: 2 },
  ],
};
const open = (options: ShellOptions = {}) => openShell({ feature, ...options });

const nav = (id: string) => screen.getByTestId(`nav-ops:nav:${id}`);
const queryNav = (id: string) => screen.queryByTestId(`nav-ops:nav:${id}`);
const isSelected = (id: string) => nav(id).getAttribute("aria-selected") === "true";
const listedNavs = () =>
  screen.queryAllByTestId(/^nav-ops:/).map((row) => row.dataset["testid"]?.split(":").at(-1));

async function openAccount(): Promise<void> {
  fireEvent.click(screen.getByTestId("account-row"));
  await screen.findByTestId("account-page");
}

const probeControls: NativeSystemControls = { haptic: () => {} };
const probeFileServer: NativeFileServer = {
  upload: async () => "file-1",
  fileUrl: () => undefined,
  serverUrl: () => undefined,
  headers: () => ({ Authorization: "Bearer token" }),
  fileMeta: async () => null,
};
function ShellProbe(): ReactNode {
  const hasFileServer = useNativeFileServer() === probeFileServer;
  const hasControls = useSystemControls() === probeControls;
  return <div data-testid="probe">{JSON.stringify({ hasFileServer, hasControls })}</div>;
}

describe("wide window", () => {
  test("the sidebar lists the home dashboard first, selected; the detail shows it", async () => {
    open();
    screen.getByTestId("split-drawn");
    expect(listedNavs()).toStrictEqual(["overview", "tickets", "notes"]);
    expect(isSelected("overview")).toBe(true);
    expect(isSelected("tickets")).toBe(false);
    await screen.findByTestId("dashboard-home-status");
  });

  const hiddenScreens = ["ops:screen:notes"];
  const all = ["ops:screen:overview", "ops:screen:tickets", "ops:screen:notes"];
  test.each<[name: string, limits: ShellOptions, listed: string[]]>([
    ["a hidden screen leaves, the others stay", { hiddenScreens }, ["overview", "tickets"]],
    [
      "hiddenScreens still removes on top of an allow list",
      { hiddenScreens, visibleScreens: all },
      ["overview", "tickets"],
    ],
    ["an allow list drops what it does not name", { visibleScreens: hiddenScreens }, ["notes"]],
  ])("sidebar entries: %s", (_name, limits, listed) => {
    open(limits);
    expect(listedNavs()).toEqual(listed);
  });

  test("a custom screen reaches the file server and the system controls", async () => {
    const probeNav = { id: "probe", label: "Probe", screen: "probe", order: 4 };
    open({
      controls: probeControls,
      feature: { ...feature, navs: [...(feature.navs ?? []), probeNav] },
      customScreens: { probe: ShellProbe },
      fileServer: probeFileServer,
    });
    fireEvent.click(nav("probe"));
    const probe = await screen.findByTestId("probe");
    expect(probe.textContent).toBe('{"hasFileServer":true,"hasControls":true}');
  });

  test("a single own plus entry opens its screen on the first tap, without a menu", async () => {
    open({
      controls: { Split: StandInSplit },
      homeCreateEntries: [{ screenId: "notes", label: "Write a note" }],
    });
    const plus = screen.getByTestId("sidebar-create");
    expect(plus.getAttribute("aria-label")).toBe("Write a note");
    fireEvent.click(plus);
    await waitFor(() => expect(isSelected("notes")).toBe(true));
  });

  test("picking an entry replaces the detail; the sidebar stays and marks the pick", async () => {
    open();
    await screen.findByTestId("dashboard-home-status");
    fireEvent.click(nav("tickets"));
    await waitFor(() => expect(screen.queryByTestId("dashboard-home-status")).toBeNull());
    expect(isSelected("tickets")).toBe(true);
    expect(isSelected("overview")).toBe(false);
    nav("notes");
  });

  test("the drawn sidebar has its search in the navigation header and folds by toggle", () => {
    open();
    expect(screen.queryByTestId("sidebar-search")).toBeNull();
    const expanded = () => screen.getByTestId("sidebar-toggle").getAttribute("aria-expanded");
    expect(expanded()).toBe("true");
    fireEvent.click(screen.getByTestId("sidebar-toggle"));
    expect(expanded()).toBe("false");
    fireEvent.click(screen.getByTestId("sidebar-toggle"));
    expect(expanded()).toBe("true");
  });

  test("narrowing and widening again keeps the pick", async () => {
    open();
    fireEvent.click(nav("notes"));
    setWindowSize(NARROW);
    await waitFor(() => expect(screen.queryByTestId("split-drawn")).toBeNull());
    setWindowSize(WIDE);
    await screen.findByTestId("split-drawn");
    expect(isSelected("notes")).toBe(true);
  });
});

describe("system split view", () => {
  test("gets the sidebar and the detail instead of the drawn columns", async () => {
    open({ controls: { Split: StandInSplit } });
    expect(screen.queryByTestId("split-drawn")).toBeNull();
    within(screen.getByTestId("split-sidebar")).getByTestId("nav-ops:nav:overview");
    const detail = within(screen.getByTestId("split-detail"));
    await detail.findByTestId("dashboard-home-status");
    expect(detail.queryByTestId("nav-list")).toBeNull();
  });

  test("its sidebar draws its own search field, which filters the menu", () => {
    open({ controls: { Split: StandInSplit } });
    fireEvent.change(screen.getByTestId("sidebar-search"), { target: { value: "tick" } });
    expect(queryNav("notes")).toBeNull();
    nav("tickets");
    expect(screen.queryByTestId("account-row")).toBeNull();
    fireEvent.change(screen.getByTestId("sidebar-search"), { target: { value: "" } });
    screen.getByTestId("account-row");
  });
});

describe("account page", () => {
  test("the account row opens it in the detail column", async () => {
    open();
    expect(screen.queryByTestId("sign-out")).toBeNull();
    await openAccount();
    screen.getByTestId("sign-out");
    nav("tickets");
  });

  describe("on Android", () => {
    onPlatform("android");
    afterEach(() => mock.restore());

    test("signing out asks in the Material dialog, not the system alert", async () => {
      const systemAlert = spyOn(Alert, "alert").mockImplementation(() => {});
      const signedOut: string[] = [];
      open({ onSignOut: () => signedOut.push("out") });
      await openAccount();
      fireEvent.click(screen.getByTestId("sign-out"));
      const dialog = within(screen.getByTestId("android-dialog"));
      expect(systemAlert).not.toHaveBeenCalled();
      expect(signedOut).toEqual([]);
      fireEvent.click(dialog.getByRole("button", { name: "Sign out" }));
      expect(signedOut).toEqual(["out"]);
    });
  });
});

describe("workspaces", () => {
  const adminOnly = {
    definition: { id: "admin", label: "Admin", access: { roles: ["Admin"] } },
    navMembers: ["ops:nav:tickets"],
  };
  test.each([
    ["without access sees none of its entries", "driver", []],
    ["with access sees only the entries the workspace lists", "Admin", ["tickets"]],
  ])("one declared workspace: a user %s", (_name, role, listed) => {
    open({ width: NARROW, workspaces: [adminOnly], roles: [role] });
    expect(listedNavs()).toEqual(listed);
  });

  const twoAreas = [
    { definition: { id: "desk", label: "Desk" }, navMembers: ["ops:nav:notes"] },
    { definition: { id: "field", label: "Field" }, navMembers: ["ops:nav:tickets"] },
  ];
  test("an area whose whole menu is hidden is no choice, so the choice disappears", async () => {
    open({ workspaces: twoAreas, hiddenScreens: ["ops:screen:notes"] });
    await openAccount();
    expect(screen.queryByTestId("workspace-list")).toBeNull();
    nav("tickets");
  });

  test("with both areas showing something, both stay a choice", async () => {
    open({ workspaces: twoAreas });
    await openAccount();
    screen.getByTestId("workspace-desk");
    screen.getByTestId("workspace-field");
  });
});

test("a narrow window stays the start page: menu, dashboard above, no sidebar", async () => {
  open({ width: NARROW });
  expect(screen.queryByTestId("split-drawn")).toBeNull();
  screen.getByTestId("nav-list");
  await screen.findByTestId("dashboard-home-status");
  expect(queryNav("overview")).toBeNull();
  nav("tickets");
});
