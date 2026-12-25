// Panels that embed another screen of the app.
import { describe, expect, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { defaultPrimitives, EmbeddedFormProvider } from "../primitives/index.tsx";
import {
  type DashboardSetup,
  failure,
  findPanel,
  never,
  noPanel,
  type PanelOf,
  panel,
  resetBrowserAfterEach,
  showDashboard,
  stat,
} from "./_dashboard-stage.tsx";
import { type Answer, act, render, screen, taskEntity, within } from "./test-utils.tsx";

resetBrowserAfterEach();

type ScreenPanel = PanelOf<"screen">;
const embed = (id: string, target: string, extra: Partial<ScreenPanel> = {}): ScreenPanel => ({
  kind: "screen",
  id,
  screen: target,
  ...extra,
});

describe("screens of other features", () => {
  const signedIn = { openToAll: { reason: "test handler callable by any signed-in test user" } };
  // fillHeight lists carry no screen padding at all, the padding is asserted below.
  const sessionList = (
    id: string,
    query: string,
    access: ScreenDefinition["access"],
  ): ScreenDefinition => ({
    id,
    type: "projectionList",
    query: `demo:query:${query}`,
    columns: ["userAgent"],
    fillHeight: false,
    access,
  });
  const sessions = {
    featureName: "sessions",
    entities: {},
    screens: [
      sessionList("my-sessions", "mine", signedIn),
      sessionList("session-list", "all", { roles: ["SystemAdmin"] }),
    ],
  };
  const enable: ScreenDefinition = {
    id: "enable",
    type: "secretMint",
    handler: "mfa:write:enable-start",
    fields: {},
    layout: { sections: [] },
    submitLabel: "mfa.enable.start",
    reveal: { fields: [{ field: "recoveryCodes", label: "codes", display: "list" }] },
    access: signedIn,
  };
  const disable: ScreenDefinition = {
    id: "disable",
    type: "actionForm",
    handler: "mfa:write:disable",
    fields: { code: { type: "text", required: true } },
    layout: { sections: [{ fields: ["code"] }] },
    submitLabel: "mfa.disable.submit",
    access: signedIn,
  };
  const mfa = { featureName: "mfa", entities: {}, screens: [enable, disable] };

  const whenEnabled = (eq: boolean) => ({
    visibleWhen: { query: "demo:query:mfa", field: "enabled", eq },
  });
  const sessionsPanel = embed("sessions", "sessions:screen:my-sessions", {
    label: "demo:sessions",
  });
  const board = [
    embed("enable", "mfa:screen:enable", whenEnabled(false)),
    embed("disable", "mfa:screen:disable", whenEnabled(true)),
    sessionsPanel,
    embed("admin", "sessions:screen:session-list"),
  ];

  const show = (panels: ScreenPanel | readonly ScreenPanel[], status: Answer) =>
    showDashboard(
      panels,
      {
        mfa: status,
        mine: { rows: [{ id: "s1", userAgent: "Firefox on Linux" }], nextCursor: null },
        all: { rows: [{ id: "x", userAgent: "ADMIN ROW" }], nextCursor: null },
      },
      { appFeatures: [sessions, mfa], roles: ["User"] },
    );
  const sessionsLoaded = () => screen.findByText("Firefox on Linux");

  test("a list shows under its label, one the user may not open is gone, no banner", async () => {
    show(board, { enabled: false });
    await sessionsLoaded();
    within(panel("sessions")).getByText("demo:sessions");
    expect(noPanel("admin")).toBe(true);
    expect(screen.queryByText("ADMIN ROW")).toBeNull();
    expect(screen.queryByTestId("kumiko-screen-access-denied")).toBeNull();
  });

  test.each([
    [false, "enable", "disable"],
    [true, "disable", "enable"],
  ])("visibleWhen: enabled %p shows only %s, asked once", async (enabled, shown, hidden) => {
    const { asked } = show(board, { enabled });
    await findPanel(shown);
    expect(noPanel(hidden)).toBe(true);
    expect(asked("mfa")).toHaveLength(1);
  });

  test("if the visibleWhen query fails, the panels show the error, not nothing", async () => {
    show(board, failure);
    within(await findPanel("enable")).getByRole("alert");
    panel("disable");
  });

  test.each([
    [undefined, true],
    [true, false],
  ])("chromeless %p keeps card and screen padding: %p", async (chromeless, kept) => {
    show({ ...sessionsPanel, chromeless }, {});
    await sessionsLoaded();
    expect(panel("sessions").querySelector("[data-slot=card]") !== null).toBe(kept);
    expect(panel("sessions").querySelector(".px-4") !== null).toBe(kept);
    screen.getByText("demo:sessions");
  });

  describe("fallback", () => {
    const withFallback = embed("mfa", "mfa:screen:disable", {
      ...whenEnabled(true),
      fallback: "sessions:screen:my-sessions",
    });

    test.each<[string, Answer]>([
      ["visibleWhen is unmet", { enabled: false }],
      ["its query fails", failure],
    ])("takes the panel's place when %s, without an error", async (_name, status) => {
      show(withFallback, status);
      await sessionsLoaded();
      within(panel("mfa")).getByText("Firefox on Linux");
      expect(screen.queryByText("mfa.disable.submit")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    test("stays away once visibleWhen is met", async () => {
      show(withFallback, { enabled: true });
      await screen.findByText("mfa.disable.submit");
      expect(screen.queryByText("Firefox on Linux")).toBeNull();
    });

    test("is not mounted before visibleWhen is answered", async () => {
      const { asked } = show(withFallback, never);
      await act(async () => {});
      expect(asked("mfa")).toHaveLength(1);
      expect(asked("mine")).toStrictEqual([]);
      expect(noPanel("mfa")).toBe(true);
    });

    test("follows chromeless as well", async () => {
      show({ ...withFallback, chromeless: true }, { enabled: false });
      await sessionsLoaded();
      expect(panel("mfa").querySelector("[data-slot=card]")).toBeNull();
    });
  });
});

describe("folding rows", () => {
  const form = (id: string): ScreenDefinition => ({
    id,
    type: "actionForm",
    handler: "demo:write:noop",
    fields: { code: { type: "text" } },
    layout: { sections: [{ fields: ["code"] }] },
    submitLabel: `${id}.submit`,
    access: { openToAll: { reason: "test form" } },
  });
  const appFeatures = [{ featureName: "demo", entities: {}, screens: [form("one"), form("two")] }];
  const row = (id: string) =>
    embed(id, `demo:screen:${id}`, {
      label: `demo:${id}`,
      collapsed: { row: id, actionLabel: "demo:change" },
    });
  const toggle = (id: string) => screen.getByTestId(`dashboard-panel-${id}-toggle`);

  test("a form stays closed until its row is opened, and only one is open", async () => {
    showDashboard([row("one"), row("two")], {}, { appFeatures, roles: ["User"] });
    await findPanel("one");
    expect(screen.queryByText("one.submit")).toBeNull();
    expect(toggle("one").getAttribute("aria-expanded")).toBe("false");

    act(() => toggle("one").click());
    await screen.findByText("one.submit");
    expect(toggle("one").getAttribute("aria-expanded")).toBe("true");

    act(() => toggle("two").click());
    await screen.findByText("two.submit");
    expect(screen.queryByText("one.submit")).toBeNull();
  });
});

describe("head of an embedded screen", () => {
  const detail: ScreenDefinition = {
    id: "site-detail",
    type: "projectionDetail",
    query: "demo:query:site",
    recordTitleField: "name",
    description: "demo.description",
    layout: { sections: [{ title: "Site", fields: ["region"] }] },
  };
  const site = { id: "site-1", name: "Berlin Hub", region: "EU-North" };
  const translate = (key: string) => (key === "demo.description" ? "Translated text" : key);
  const show = (panels: Parameters<typeof showDashboard>[0], setup?: DashboardSetup) =>
    showDashboard(panels, { site }, { screens: [detail], translate, ...setup });
  const head = (part: string) => screen.queryByTestId(`dashboard-panel-site-${part}`)?.textContent;
  const chromeless = { chromeless: true } as const;

  test("projectionDetail runs with the record id, fields and header show inline", async () => {
    const board = { record: { param: "siteId", payloadKey: "id" } };
    const { asked } = show(embed("site", "site-detail"), { board, at: "?siteId=site-1" });
    await screen.findByText("EU-North");
    expect(asked("site")).toContainEqual({ id: "site-1" });
    expect(panel("site").textContent).toContain("EU-North");
    expect(panel("site").textContent).toContain("Berlin Hub");
  });

  test("chromeless: title and description become the section head, no badge or stamp", async () => {
    show(embed("site", "site-detail", chromeless), { at: "?siteId=site-1" });
    await screen.findByTestId("dashboard-panel-site-title");
    expect(head("title")).toBe("site-detail");
    expect(head("description")).toBe("Translated text");
    expect(head("status")).toBeUndefined();
    expect(screen.queryByTestId("dashboard-board-updated-at")).toBeNull();
  });

  test("the panel's own label and statusBadge show beside each other", async () => {
    const statusBadge = { label: "demo.on", tone: "ok" } as const;
    show(embed("site", "site-detail", { ...chromeless, label: "demo.title", statusBadge }));
    await screen.findByTestId("dashboard-panel-site-title");
    expect(head("title")).toBe("demo.title");
    expect(head("status")).toBe("demo.on");
  });

  test("a data panel beside it brings the updated-at stamp back", async () => {
    show([embed("site", "site-detail", chromeless), stat("count")]);
    await screen.findByTestId("dashboard-board-updated-at");
  });

  const listBase = { id: "task-list", columns: ["title"], description: "demo.description" };
  test.each<ScreenDefinition>([
    { ...listBase, type: "entityList", entity: "task" },
    { ...listBase, type: "projectionList", query: "demo:query:task:list" },
  ])("$type: the description shows once, in the panel head, not in a toolbar", async (list) => {
    const rows = [{ id: "r1", title: "Alpha" }];
    const setup = { screens: [list], entities: { task: taskEntity }, translate };
    const answers = { "task:list": { rows, nextCursor: null } };
    showDashboard(embed("site", "task-list", chromeless), answers, setup);
    await screen.findByText("Alpha");
    expect(screen.getAllByText("Translated text")).toHaveLength(1);
    expect(head("description")).toBe("Translated text");
    expect(screen.queryByTestId(/(^render-list-toolbar$)|(-toolbar$)/)).toBeNull();
  });
});

test("an embedded form's submit row sits left under the fields without a divider", () => {
  const { Form } = defaultPrimitives;
  render(
    <EmbeddedFormProvider>
      <Form onSubmit={() => {}} testId="f" actions={<button type="submit">Send</button>}>
        <span>field</span>
      </Form>
    </EmbeddedFormProvider>,
  );
  const row = screen.getByTestId("f-footer");
  expect(row.className).not.toContain("border-t");
  expect(row.className).not.toContain("justify-end");
});
