import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { routedNavigation } from "../test-setup/routed-navigator-fake.tsx";
import { onRoutedStack, openShell, opsFeature, pushPage } from "./_shell-stage.tsx";

const { stackAfterSwitch } = await import("../bottom-bar-areas.ts");
const { Platform } = await import("react-native");
const platformBefore = Platform.OS;
beforeAll(() => {
  Platform.OS = "android";
});
afterAll(() => {
  Platform.OS = platformBefore;
});
onRoutedStack();

const feature = {
  ...opsFeature,
  navs: [
    { id: "start", label: "Start", screen: "tickets", order: 0, home: true },
    { id: "notes", label: "Notes", screen: "notes", order: 1 },
    { id: "archive", label: "Archive", screen: "archive", order: 2 },
  ],
};

const tab = (screenId: string) => screen.getByTestId(`bottom-bar-${screenId}`);

describe("bottom bar", () => {
  test("switches areas, marks the open one and offers the rest under More", async () => {
    openShell({ width: 400, feature, bottomBarScreens: ["notes"] });
    expect(tab("__home").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tab("notes"));
    await waitFor(() => expect(tab("notes").getAttribute("aria-selected")).toBe("true"));
    await screen.findByText("Note one");
    fireEvent.click(tab("__more"));
    fireEvent.click(await screen.findByText("Archive"));
    await waitFor(() => expect(tab("__more").getAttribute("aria-selected")).toBe("true"));
  });

  test("an app without the setting has no bar", () => {
    openShell({ width: 400, feature });
    expect(screen.queryByTestId("bottom-bar")).toBeNull();
  });
});

describe("way back per area", () => {
  const page = (screenId: string) => ({
    key: screenId,
    name: "screen" as const,
    params: { screenId },
  });
  const home = page("__home");
  const isForm = (route: { readonly key: string }): boolean => route.key === "edit";

  test("leaving keeps the pages up to the first form, a second tap returns to the first page", () => {
    const memory = new Map();
    const stack = [home, page("notes"), page("note"), page("edit")];
    const away = stackAfterSwitch({ stack, memory, from: "notes", to: "__home", isForm });
    expect(away.map((route) => route.key)).toEqual(["__home"]);
    const back = stackAfterSwitch({ stack: away, memory, from: "__home", to: "notes", isForm });
    expect(back.map((route) => route.key)).toEqual(["__home", "notes", "note"]);
    const top = stackAfterSwitch({ stack: back, memory, from: "notes", to: "notes", isForm });
    expect(top.map((route) => route.key)).toEqual(["__home", "notes"]);
  });

  test("a page picked again from More starts afresh", () => {
    const pick = (stack: readonly ReturnType<typeof page>[]) =>
      stackAfterSwitch({ stack, memory: new Map(), from: "__more", to: "__account", isForm });
    const [first, second] = [pick([home]), pick([home, page("__account")])].map(
      (stack) => stack[1]?.key,
    );
    expect(first).toBeDefined();
    expect(second).not.toBe(first);
  });
});

describe("bottom bar with a form open", () => {
  const text = { type: "text", allowPlaintext: "is_business_data" } as const;
  const formFeature = {
    ...feature,
    entities: { ticket: { name: "ticket", fields: { title: text } } },
    screens: [
      ...feature.screens,
      {
        id: "quick-note",
        type: "actionForm" as const,
        handler: "ops:write:note",
        fields: { note: { type: "text" as const } },
        layout: { sections: [{ columns: 1 as const, fields: ["note"] }] },
      },
      {
        id: "ticket-edit",
        type: "entityEdit" as const,
        entity: "ticket",
        layout: { sections: [{ columns: 1 as const, fields: ["title"] }] },
      },
    ],
  };
  const input = (): HTMLInputElement => {
    const found = document.querySelector<HTMLInputElement>("input, textarea");
    if (found === null) throw new Error("no input on screen");
    return found;
  };
  const stackIds = (): readonly unknown[] =>
    routedNavigation()
      .getState()
      .routes.map(({ params }) => (params as { readonly screenId?: string } | undefined)?.screenId);

  async function openForm(screenId: string, entityId?: string): Promise<void> {
    openShell({ width: 400, feature: formFeature, bottomBarScreens: ["notes"] });
    pushPage({ screenId, ...(entityId !== undefined && { entityId }) });
    await waitFor(() => input());
  }

  test("without input the bar switches at once", async () => {
    await openForm("quick-note");
    fireEvent.click(tab("notes"));
    await screen.findByText("Note one");
    expect(screen.queryByText("Discard")).toBeNull();
    expect(stackIds()).toEqual(["__home", "notes"]);
  });

  for (const target of ["notes", "__home"]) {
    test(`with input a tap on ${target} asks first; cancel keeps everything`, async () => {
      await openForm("quick-note");
      fireEvent.change(input(), { target: { value: "half a report" } });
      fireEvent.click(tab(target));
      fireEvent.click(await screen.findByText("Cancel"));
      expect(stackIds()).toEqual(["__home", "quick-note"]);
      expect(input().value).toBe("half a report");

      fireEvent.click(tab(target));
      fireEvent.click(await screen.findByText("Discard"));
      await waitFor(() => expect(stackIds()).not.toContain("quick-note"));
    });
  }

  test("a discarded change of a record does not come back with its area", async () => {
    openShell({ width: 400, feature: formFeature, bottomBarScreens: ["notes"] });
    fireEvent.click(tab("notes"));
    pushPage({ screenId: "ticket-edit", entityId: "r1" });
    await waitFor(() => input());
    fireEvent.change(input(), { target: { value: "half a change" } });
    fireEvent.click(tab("__home"));
    fireEvent.click(await screen.findByText("Discard"));
    await waitFor(() => expect(stackIds()).toEqual(["__home"]));
    fireEvent.click(tab("notes"));
    await waitFor(() => expect(stackIds()).toContain("notes"));
    expect(document.body.innerHTML).not.toContain("half a change");
  });
});

describe("start page above the bar", () => {
  const withDashboard = {
    ...feature,
    screens: [...feature.screens, { id: "overview", type: "dashboard" as const, panels: [] }],
    navs: [
      { id: "start", label: "Start", screen: "overview", order: 0, home: true },
      ...feature.navs.slice(1),
    ],
  };

  test("lists no menu while the bar holds it", () => {
    openShell({ width: 400, feature: withDashboard, bottomBarScreens: ["notes"] });
    expect(screen.queryByTestId("nav-ops:nav:archive")).toBeNull();
  });

  test("keeps the menu without a bar", async () => {
    openShell({ width: 400, feature: withDashboard });
    await screen.findByTestId("nav-ops:nav:archive");
  });
});
